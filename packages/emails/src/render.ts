import { BRAND, COPY, EMAIL_DATA, isRtl, type EmailData, type EmailLocale, type EmailTemplate } from "./templates.js";

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  dir: "ltr" | "rtl";
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const fill = (tpl: string, data: Record<string, string>, escape: (s: string) => string): string =>
  tpl.replace(/\{(\w+)\}/g, (_m, k: string) => escape(data[k] ?? ""));

/** Renders a template to subject, inline-styled HTML (no external CSS) and plain text. Throws if `data` does not match the template. */
export function renderEmail<T extends EmailTemplate>(template: T, locale: EmailLocale, data: EmailData<T>): RenderedEmail {
  const parsed = EMAIL_DATA[template].parse(data) as Record<string, string>;
  const copy = COPY[template][locale];
  const dir = isRtl(locale) ? "rtl" : "ltr";
  const align = dir === "rtl" ? "right" : "left";
  const plain = (s: string) => s;
  const subject = fill(copy.subject, parsed, plain);
  const heading = fill(copy.heading, parsed, plain);
  const paragraphs = copy.body.map((p) => fill(p, parsed, plain));
  const ctaUrl = copy.cta ? parsed[copy.cta.urlKey]! : undefined;

  const bodyHtml = copy.body
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:1.5;color:#1f2937">${fill(p, parsed, esc)}</p>`)
    .join("\n");
  const ctaHtml = copy.cta
    ? `<p style="margin:24px 0"><a href="${esc(ctaUrl!)}" style="display:inline-block;padding:12px 24px;background:#4f46e5;color:#ffffff;text-decoration:none;border-radius:8px;font-weight:600">${esc(copy.cta.label)}</a></p>`
    : "";
  const html = `<!doctype html>
<html lang="${locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f3f4f6;font-family:Helvetica,Arial,Tahoma,sans-serif">
<div style="max-width:560px;margin:0 auto;padding:32px;background:#ffffff;border-radius:12px;text-align:${align}" dir="${dir}">
<p style="margin:0 0 24px;font-size:14px;font-weight:700;color:#4f46e5">${BRAND}</p>
<h1 style="margin:0 0 16px;font-size:22px;color:#111827">${esc(heading)}</h1>
${bodyHtml}
${ctaHtml}
</div>
</body>
</html>
`;
  const text = [heading, "", ...paragraphs, ...(copy.cta ? ["", `${copy.cta.label}: ${ctaUrl}`] : []), "", `-- ${BRAND}`, ""].join("\n");
  return { subject, html, text, dir };
}
