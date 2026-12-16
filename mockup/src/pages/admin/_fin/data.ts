export type Account = { code: string; name: string; type: "Asset" | "Liability" | "Equity" | "Revenue" | "Expense" | "Other"; bal: number }
export const accounts: Account[] = [
  { code: "1000", name: "Treasury: crypto wallets", type: "Asset", bal: 18420.5 },
  { code: "1005", name: "Processor balance: Stripe", type: "Asset", bal: 6240 },
  { code: "1006", name: "Processor reserve / held funds", type: "Asset", bal: 3100 },
  { code: "1010", name: "Bank: foreign", type: "Asset", bal: 41280.75 },
  { code: "1100", name: "Payments in transit", type: "Asset", bal: 2210 },
  { code: "1300", name: "Fulfiller floats (IRR advances)", type: "Asset", bal: 9840.2 },
  { code: "1400", name: "Dispute funds withdrawn", type: "Asset", bal: 184 },
  { code: "2000", name: "Customer wallet balances", type: "Liability", bal: 3720.4 },
  { code: "2010", name: "Deferred revenue (paid, not delivered)", type: "Liability", bal: 11860 },
  { code: "2020", name: "Prepaid subscriptions", type: "Liability", bal: 5430 },
  { code: "2100", name: "Accounts payable: vendors", type: "Liability", bal: 640 },
  { code: "2200", name: "Fulfiller fees payable", type: "Liability", bal: 1120 },
  { code: "3000", name: "Equity / owner contributions", type: "Equity", bal: 50000 },
  { code: "4000", name: "Product revenue", type: "Revenue", bal: 41200 },
  { code: "4010", name: "Delivery fee revenue", type: "Revenue", bal: 4380 },
  { code: "4020", name: "Service fee revenue", type: "Revenue", bal: 1960 },
  { code: "4200", name: "Refunds & credits (contra)", type: "Revenue", bal: -820 },
  { code: "5000", name: "COGS: vendor purchases", type: "Expense", bal: 31900 },
  { code: "5010", name: "COGS: vendor delivery fees", type: "Expense", bal: 1980 },
  { code: "5020", name: "Failed placements / write-offs", type: "Expense", bal: 210 },
  { code: "5030", name: "Fulfiller fees", type: "Expense", bal: 2640 },
  { code: "6010", name: "Payment / network fees", type: "Expense", bal: 1420 },
  { code: "6015", name: "Chargebacks lost + dispute fees", type: "Expense", bal: 330 },
  { code: "6300", name: "Cloud & software", type: "Expense", bal: 780 },
  { code: "7000", name: "FX gain / loss (realised)", type: "Other", bal: -265 },
]

export type Line = { acct: string; dr?: number; cr?: number; note?: string }
export type Entry = { id: string; date: string; source: string; ref: string; memo: string; lines: Line[] }
export const journal: Entry[] = [
  { id: "JE-20931", date: "16 Dec 09:12", source: "payment", ref: "SR-10484", memo: "Card payment succeeded", lines: [{ acct: "1005", dr: 69 }, { acct: "2010", cr: 69 }] },
  { id: "JE-20932", date: "16 Dec 09:12", source: "payment", ref: "SR-10484", memo: "Stripe fee", lines: [{ acct: "6010", dr: 2.31 }, { acct: "1005", cr: 2.31 }] },
  { id: "JE-20925", date: "16 Dec 08:40", source: "order", ref: "SR-10482", memo: "Delivered: revenue recognised", lines: [{ acct: "2010", dr: 100 }, { acct: "4000", cr: 92 }, { acct: "4010", cr: 5 }, { acct: "4020", cr: 3 }] },
  { id: "JE-20919", date: "16 Dec 08:05", source: "fulfillment", ref: "SR-10482", memo: "Receipt reconciled (IRR 56.1M @ 1,042,500)", lines: [{ acct: "5000", dr: 51.2 }, { acct: "5010", dr: 2.6 }, { acct: "1300", cr: 53.8 }] },
  { id: "JE-20911", date: "15 Dec 18:30", source: "payout", ref: "po_1QxA", memo: "Stripe daily payout to bank", lines: [{ acct: "1010", dr: 3880 }, { acct: "1005", cr: 3880 }] },
  { id: "JE-20897", date: "15 Dec 14:02", source: "float_topup", ref: "FT-0112", memo: "Float top-up Leila H. (120M IRR)", lines: [{ acct: "1300", dr: 115.1 }, { acct: "7000", dr: 1.4 }, { acct: "1010", cr: 116.5 }] },
  { id: "JE-20880", date: "15 Dec 11:20", source: "dispute", ref: "dp_8821", memo: "Dispute opened + fee", lines: [{ acct: "1400", dr: 69 }, { acct: "6015", dr: 15 }, { acct: "1005", cr: 84 }] },
  { id: "JE-20871", date: "14 Dec 16:44", source: "payment", ref: "tx_0xa91", memo: "USDC payment confirmed", lines: [{ acct: "1000", dr: 149 }, { acct: "2010", cr: 149 }] },
]
export const sources = ["order", "payment", "payout", "fulfillment", "float_topup", "dispute"]
