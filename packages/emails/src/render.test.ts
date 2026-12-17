import { describe, expect, it } from "vitest";
import { EMAIL_TEMPLATES, LOCALES, renderEmail, sampleData } from "./index.js";

describe("email templates", () => {
  for (const template of EMAIL_TEMPLATES) {
    for (const locale of LOCALES) {
      it(`${template} / ${locale}`, () => {
        const r = renderEmail(template, locale, sampleData(template, locale));
        expect(r).toMatchSnapshot();
        expect(r.dir).toBe(locale === "fa" ? "rtl" : "ltr");
        expect(r.html).not.toMatch(/<link|@import|<style/);
        expect(r.text).not.toMatch(/\{\w+\}/);
      });
    }
  }

  it("escapes HTML in data and rejects bad data", () => {
    const d = { ...sampleData("order_confirmed", "en"), name: "<b>x</b>" };
    expect(renderEmail("order_confirmed", "en", d).html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(() => renderEmail("order_confirmed", "en", { name: "x" } as never)).toThrow();
  });

  it("delivered links to the POD photo", () => {
    const r = renderEmail("delivered", "en", sampleData("delivered", "en"));
    expect(r.html).toContain('href="https://shop.example.com/pod/SR-1042.jpg"');
  });
});
