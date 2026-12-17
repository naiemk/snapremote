import multipart from "@fastify/multipart";
import { MAX_UPLOAD_BYTES, MEDIA_SIZES, type MediaSize } from "@snapremote/schemas";
import type { Db } from "@snapremote/db";
import type { FastifyInstance } from "fastify";
import { ApiError } from "./errors.js";
import { readRendition } from "./media.js";
import { invoke, requireScope } from "./registry.js";
import { uploadMediaImpl } from "./routes/catalog.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /v1/admin/media: multipart upload (field "file", optional "productId" and "alt" as JSON).
 * It runs the same registry route as the MCP tool upload_media, so scope and audit are identical.
 * GET /v1/media/:id/:size: public, immutable webp renditions.
 */
export async function registerMediaHttp(app: FastifyInstance, db: Db): Promise<void> {
  await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 } });

  app.post("/v1/admin/media", { preHandler: requireScope(uploadMediaImpl.def.scope), schema: { tags: ["media"], consumes: ["multipart/form-data"] } }, async (req) => {
    // Read every part: field order must not matter (fields sent after the file used to be dropped).
    let buf: Buffer | undefined;
    let filename: string | undefined;
    const fields: Record<string, string> = {};
    for await (const part of req.parts()) {
      if (part.type === "file") {
        const data = await part.toBuffer();
        if (part.file.truncated) throw new ApiError(413, "file_too_large", "Images are limited to 10 MB");
        if (!part.mimetype.startsWith("image/")) throw new ApiError(400, "invalid_image", "Only image uploads are accepted");
        if (part.fieldname === "file") {
          buf = data;
          filename = part.filename.slice(0, 200);
        }
      } else if (typeof part.value === "string") {
        fields[part.fieldname] = part.value;
      }
    }
    if (!buf) throw new ApiError(400, "validation_error", 'Multipart field "file" is required');
    const field = (name: string) => fields[name] || undefined;
    let alt: unknown = {};
    const rawAlt = field("alt");
    if (rawAlt) {
      try {
        alt = JSON.parse(rawAlt);
      } catch {
        throw new ApiError(400, "validation_error", "alt must be a JSON object");
      }
    }
    return invoke(uploadMediaImpl, { db, principal: req.principal ?? null }, { filename, dataBase64: buf.toString("base64"), alt, productId: field("productId") });
  });

  app.get<{ Params: { id: string; size: string } }>("/v1/media/:id/:size", { schema: { hide: true } }, async (req, reply) => {
    const { id, size } = req.params;
    const n = Number(size) as MediaSize;
    if (!UUID.test(id) || !MEDIA_SIZES.includes(n)) throw new ApiError(404, "not_found", "Media not found");
    const data = await readRendition(id, n).catch(() => null);
    if (!data) throw new ApiError(404, "not_found", "Media not found");
    return reply.header("content-type", "image/webp").header("cache-control", "public, max-age=31536000, immutable").send(data);
  });
}
