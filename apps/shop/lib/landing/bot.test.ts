import { describe, expect, it } from "vitest"
import { matchIntent, norm } from "./bot"

describe("landing bot", () => {
  it("normalizes Arabic letters, ZWNJ and digits", () => {
    expect(norm("كارت  ۱۲۳")).toBe("کارت 123")
    expect(norm("می‌خوام")).toBe("می خوام")
  })
  it.each([
    ["How does it work?", "how"],
    ["چطور سفارش بدم؟", "how"],
    ["زمان تحویل چقدره", "delivery"],
    ["كارت پرداخت", "pay"],
    ["میوه تازه است؟", "fresh"],
    ["I can't find rice", "notfound"],
    ["پشتیبانی", "human"],
    ["مرجوعی", "refund"],
    ["سلام", "hello"],
    ["thanks", "thanks"],
  ])("%s -> %s", (q, intent) => expect(matchIntent(q)).toBe(intent))
  it("returns null for unknown text", () => {
    expect(matchIntent("qwerty zxcv")).toBeNull()
    expect(matchIntent("")).toBeNull()
  })
})
