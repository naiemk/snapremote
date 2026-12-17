import { MAX_UPLOAD_BYTES, MEDIA_SIZES, type MediaSize } from "@snapremote/schemas";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { ApiError } from "./errors.js";

/** Where renditions live. Read at call time so tests can point it at a temp dir. */
export const uploadDir = (): string => process.env.UPLOAD_DIR || "/data/uploads";

const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp", "gif", "avif"]);

export interface Rendition {
  name: string;
  path: string;
  width: number;
  height: number;
  format: "webp";
}

export interface ProcessedImage {
  width: number;
  height: number;
  mime: string;
  variants: Rendition[];
}

export const renditionPath = (id: string, size: MediaSize) => `${id}/${size}.webp`;

/** Validates the bytes really are an image, then writes webp renditions (320/640/1280, never enlarged). */
export async function processImage(id: string, data: Buffer): Promise<ProcessedImage> {
  if (data.length === 0) throw new ApiError(400, "invalid_image", "Empty file");
  if (data.length > MAX_UPLOAD_BYTES) throw new ApiError(413, "file_too_large", "Images are limited to 10 MB");
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(data, { limitInputPixels: 100_000_000 }).metadata();
  } catch {
    throw new ApiError(400, "invalid_image", "The file is not a readable image");
  }
  if (!meta.format || !ALLOWED_FORMATS.has(meta.format) || !meta.width || !meta.height) {
    throw new ApiError(400, "invalid_image", "Only JPEG, PNG, WebP, GIF and AVIF images are accepted");
  }
  const dir = join(uploadDir(), id);
  await mkdir(dir, { recursive: true });
  try {
    const variants: Rendition[] = [];
    for (const size of MEDIA_SIZES) {
      const { data: out, info } = await sharp(data, { limitInputPixels: 100_000_000 })
        .rotate()
        .resize({ width: size, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer({ resolveWithObject: true });
      await writeFile(join(uploadDir(), renditionPath(id, size)), out);
      variants.push({ name: String(size), path: renditionPath(id, size), width: info.width, height: info.height, format: "webp" });
    }
    return { width: meta.width, height: meta.height, mime: `image/${meta.format}`, variants };
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
}

export const removeImageFiles = (id: string) => rm(join(uploadDir(), id), { recursive: true, force: true });

export const readRendition = (id: string, size: MediaSize) => readFile(join(uploadDir(), renditionPath(id, size)));
