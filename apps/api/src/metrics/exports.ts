import { and, eq, gte, lt, ne, sql } from "drizzle-orm";
import { orders, users, wallets } from "@snapremote/db";
import { money, toDecimalString } from "@snapremote/money";
import type { Conn } from "../payments/service.js";
import { DAY_MS, dayStart, foldFinancials, isoDay, loadBalances, loadActivity, loadDeliveredOrders, validateRange, type ActivityRow } from "./index.js";

type Cell = string | number | bigint | null;

/** RFC 4180 quoting; text cells starting with a formula character are neutralised (spreadsheet injection). */
function cell(v: Cell, text = false): string {
  if (v === null) return "";
  let s = String(v);
  if (text && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
const csv = (rows: Cell[][], textCols: Set<number> = new Set()) => rows.map((r, i) => r.map((v, j) => cell(v, i > 0 && typeof v === "string" && textCols.has(j))).join(",")).join("\r\n") + "\r\n";
const dec = (minor: bigint, currency: string) => toDecimalString(money(minor, currency));

const ytd = (now: Date) => ({ from: `${now.getUTCFullYear()}-01-01`, to: isoDay(now) });

/** Per currency: every account's debit and credit as of the end of `asOf` (default now). Each currency block ends in a TOTAL row (debit = credit). */
export async function trialBalanceCsv(c: Conn, o: { asOf?: string; currency?: string }, now = new Date()) {
  const before = o.asOf ? new Date(dayStart(o.asOf).getTime() + DAY_MS) : new Date(now.getTime() + 1);
  const rows = await loadBalances(c, before, o.currency);
  const out: Cell[][] = [["currency", "code", "name", "type", "debit_minor", "credit_minor", "debit", "credit"]];
  for (const cur of [...new Set(rows.map((r) => r.currency))].sort()) {
    let d = 0n;
    let cr = 0n;
    for (const r of rows.filter((x) => x.currency === cur)) {
      d += r.debit;
      cr += r.credit;
      out.push([cur, r.code, r.name, r.type, r.debit, r.credit, dec(r.debit, cur), dec(r.credit, cur)]);
    }
    out.push([cur, "TOTAL", "", "", d, cr, dec(d, cur), dec(cr, cur)]);
  }
  return csv(out, new Set([2]));
}

/** Monthly P&L per currency from the same figures as the dashboard (net revenue, COGS, gross margin, fees, contribution). */
export async function pnlByMonthCsv(c: Conn, o: { from?: string; to?: string; currency?: string }, now = new Date()) {
  const r = { ...ytd(now), ...(o.from ? { from: o.from } : {}), ...(o.to ? { to: o.to } : {}) };
  validateRange(r);
  const [activity, delivered] = await Promise.all([loadActivity(c, r, o.currency), loadDeliveredOrders(c, r, o.currency)]);
  const out: Cell[][] = [["month", "currency", "orders_delivered", "product_revenue_minor", "delivery_revenue_minor", "discounts_minor", "refunds_minor", "net_revenue_minor", "cogs_minor", "gross_margin_minor", "payment_fees_minor", "contribution_minor", "fx_realised_minor"]];
  const keys = [...new Set(activity.map((a) => `${a.day.slice(0, 7)}|${a.currency}`))].sort();
  for (const k of keys) {
    const [month, cur] = k.split("|") as [string, string];
    const rows: ActivityRow[] = activity.filter((a) => a.day.slice(0, 7) === month && a.currency === cur);
    // Orders per month: day totals can double count an order delivered across days; acceptable for the register-level view only when summed per day.
    const n = delivered.byDay.filter((x) => x.day.slice(0, 7) === month && x.currency === cur).reduce((s, x) => s + x.n, 0);
    const f = foldFinancials(rows, n);
    out.push([month, cur, f.orders, f.productRevenue, f.deliveryRevenue, f.discounts, f.refunds, f.netRevenue, f.cogs, f.grossMargin, f.paymentFees, f.contribution, f.fxRealised]);
  }
  return csv(out);
}

/** One row per order placed in the range (draft carts excluded) with its processor fees and country. Tax fields are 0 until tax is modelled. */
export async function salesRegisterCsv(c: Conn, o: { from?: string; to?: string; currency?: string }, now = new Date()) {
  const r = { ...ytd(now), ...(o.from ? { from: o.from } : {}), ...(o.to ? { to: o.to } : {}) };
  const { start, end } = validateRange(r);
  const rows = await c
    .select({
      ref: orders.ref,
      placedAt: orders.placedAt,
      state: orders.state,
      currency: orders.currency,
      subtotal: orders.subtotalMinor,
      fee: orders.deliveryFeeMinor,
      discount: orders.discountMinor,
      total: orders.totalMinor,
      country: sql<string | null>`(select min(d2.country_code) from deliveries d2 where d2.order_id = orders.id)`,
      fees: sql<string>`coalesce((select sum(jl.debit_minor - jl.credit_minor) from journal_lines jl join journal_entries je on je.id = jl.entry_id join ledger_accounts la on la.id = jl.account_id join payments p on p.id::text = je.source_id where je.source_type = 'payment' and la.code = '6010' and p.order_id = orders.id), 0)::text`,
    })
    .from(orders)
    .where(and(ne(orders.state, "draft"), gte(orders.placedAt, start), lt(orders.placedAt, end), o.currency ? eq(orders.currency, o.currency) : undefined))
    .orderBy(orders.placedAt, orders.ref);
  const out: Cell[][] = [["order_ref", "placed_at", "state", "buyer_country", "currency", "subtotal_minor", "delivery_fee_minor", "discount_minor", "net_minor", "payment_fees_minor", "tax_minor", "tax_rate"]];
  for (const x of rows) out.push([x.ref, x.placedAt ? x.placedAt.toISOString() : "", x.state, x.country ?? "", x.currency, x.subtotal, x.fee, x.discount, x.total, BigInt(x.fees), 0, ""]);
  return csv(out, new Set([0]));
}

/** Balances per buyer wallet (wallets table) with a TOTAL row per currency and the ledger 2000 balance next to it; DIFFERENCE must be 0. */
export async function walletLiabilityCsv(c: Conn, o: { asOf?: string; currency?: string }) {
  const ws = await c
    .select({ email: users.email, userId: wallets.userId, currency: wallets.currency, balance: wallets.balanceMinor, promo: wallets.promoMinor })
    .from(wallets)
    .innerJoin(users, eq(users.id, wallets.userId))
    .where(and(o.currency ? eq(wallets.currency, o.currency) : undefined, sql`${wallets.balanceMinor} <> 0`))
    .orderBy(wallets.currency, users.email);
  const ledger = await loadBalances(c, new Date(Date.now() + 1), o.currency);
  const out: Cell[][] = [["currency", "buyer_id", "buyer_email", "balance_minor", "promo_minor", "balance"]];
  const curs = [...new Set([...ws.map((w) => w.currency), ...ledger.filter((l) => l.code === "2000").map((l) => l.currency)])].sort();
  for (const cur of curs) {
    let total = 0n;
    for (const w of ws.filter((x) => x.currency === cur)) {
      total += w.balance;
      out.push([cur, w.userId, w.email, w.balance, w.promo, dec(w.balance, cur)]);
    }
    const l = ledger.find((x) => x.code === "2000" && x.currency === cur);
    const l2000 = l ? l.credit - l.debit : 0n;
    out.push([cur, "TOTAL", "", total, "", dec(total, cur)]);
    out.push([cur, "LEDGER_2000", "", l2000, "", dec(l2000, cur)]);
    out.push([cur, "DIFFERENCE", "", total - l2000, "", dec(total - l2000, cur)]);
  }
  return csv(out, new Set([2]));
}

/** Balance sheet at the end of `asOf`: assets = liabilities + equity + current earnings (all revenue, expense and other accounts to date). */
export async function balanceSheetCsv(c: Conn, o: { asOf?: string; currency?: string }, now = new Date()) {
  const before = o.asOf ? new Date(dayStart(o.asOf).getTime() + DAY_MS) : new Date(now.getTime() + 1);
  const rows = await loadBalances(c, before, o.currency);
  const out: Cell[][] = [["currency", "section", "code", "name", "amount_minor", "amount"]];
  for (const cur of [...new Set(rows.map((r) => r.currency))].sort()) {
    const mine = rows.filter((r) => r.currency === cur);
    const put = (section: string, type: string, sign: 1n | -1n) => {
      let t = 0n;
      for (const r of mine.filter((x) => x.type === type)) {
        const v = sign * (r.debit - r.credit);
        t += v;
        out.push([cur, section, r.code, r.name, v, dec(v, cur)]);
      }
      out.push([cur, `total_${section}`, "", "", t, dec(t, cur)]);
      return t;
    };
    const assets = put("assets", "asset", 1n);
    const liabilities = put("liabilities", "liability", -1n);
    const equity = put("equity", "equity", -1n);
    const earnings = -mine.filter((x) => ["revenue", "expense", "other"].includes(x.type)).reduce((s, x) => s + x.debit - x.credit, 0n);
    out.push([cur, "current_earnings", "", "Current earnings", earnings, dec(earnings, cur)]);
    const le = liabilities + equity + earnings;
    out.push([cur, "total_liabilities_and_equity", "", "", le, dec(le, cur)]);
    out.push([cur, "check_assets_minus_liabilities_and_equity", "", "", assets - le, dec(assets - le, cur)]);
  }
  return csv(out, new Set([3]));
}
