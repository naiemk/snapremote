/**
 * Product requests and contact messages: the only place that knows the endpoints
 * (create_product_request, create_contact_message).
 */
export const REQUEST_SOURCES = ["landing", "search", "chatbot", "contact", "app"] as const
export type RequestSource = (typeof REQUEST_SOURCES)[number]

export type ProductRequestInput = {
  productName: string
  details?: string
  quantity?: number
  country: string
  locale: string
  name?: string
  email?: string
  /** E.164, e.g. +46701234567 */
  whatsapp?: string
  source: RequestSource
  query?: string
  /** Honeypot: must stay empty. */
  website?: string
}
export type ContactMessageInput = {
  name?: string
  email?: string
  whatsapp?: string
  message: string
  locale: string
  source: RequestSource
  website?: string
}

export class RequestFailed extends Error {
  constructor(readonly status: number) {
    super(`request failed (${status})`)
  }
}

async function post(path: string, body: unknown, idempotencyKey: string): Promise<{ id?: string }> {
  const res = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify(body),
  })
  if (!res.ok) throw new RequestFailed(res.status)
  return (await res.json().catch(() => ({}))) as { id?: string }
}

// create_product_request takes quantity as free text (it may be "2 kg"), so the number is sent as a string.
export const createProductRequest = ({ quantity, ...input }: ProductRequestInput, key: string) =>
  post("/v1/product-requests", { ...input, ...(quantity != null ? { quantity: String(quantity) } : {}) }, key)
export const createContactMessage = (input: ContactMessageInput, key: string) => post("/v1/contact", input, key)
