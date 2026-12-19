import sharp from "sharp";

import { fail } from "../errors.js";

// Originals up to this size arrive untouched; only this step resizes them, so
// a photo is never compressed twice on its way to storage.
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_STORED_BYTES = 10 * 1024 * 1024;
// Covers 48, 50 and 64 MP phone cameras.
const MAX_INPUT_PIXELS = 64_500_000;

// One vCPU is shared with PostgreSQL and LibreOffice in the pilot VPS.
sharp.concurrency(1);
sharp.cache({ memory: 16, files: 0, items: 32 });

export async function prepareMediaImage(dataUrl: string) {
  const match =
    /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(
      dataUrl,
    );
  if (!match) throw fail(422, "Use PNG, JPEG ou WebP.");
  const source = Buffer.from(match[2], "base64");
  if (source.length > MAX_UPLOAD_BYTES)
    throw fail(422, "Imagem maior que 25 MB.");

  let bytes: Buffer;
  let mime: "image/png" | "image/jpeg";
  try {
    const image = sharp(source, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: "warning",
    });
    const original = await image.metadata();
    mime = original.hasAlpha ? "image/png" : "image/jpeg";
    const normalized = image.rotate().resize({
      width: 3200,
      height: 3200,
      fit: "inside",
      withoutEnlargement: true,
    });
    bytes =
      mime === "image/png"
        ? await normalized.png({ compressionLevel: 9 }).toBuffer()
        : await normalized.jpeg({ quality: 82 }).toBuffer();

    if (bytes.length > MAX_STORED_BYTES) {
      bytes = await sharp(source, {
        limitInputPixels: MAX_INPUT_PIXELS,
        failOn: "warning",
      })
        .rotate()
        .resize({
          width: 2400,
          height: 2400,
          fit: "inside",
          withoutEnlargement: true,
        })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 72 })
        .toBuffer();
      mime = "image/jpeg";
    }
  } catch {
    throw fail(422, "Imagem inválida ou excede 64 megapixels.");
  }
  if (bytes.length > MAX_STORED_BYTES)
    throw fail(422, "Não foi possível reduzir esta imagem.");
  const { width, height } = await sharp(bytes).metadata();
  return { bytes, mime, width, height };
}

// Documents show photos at most 5.8 inches wide, so this keeps about 280 dpi.
// The stored photo stays as it is; only the copy inside the document is lighter.
const DOCUMENT_PIXELS = 1600;

export async function documentImage(bytes: Buffer) {
  // A damaged old photo still goes into the document, as far as it can be read.
  const image = sharp(bytes, { limitInputPixels: 40_000_000, failOn: "none" });
  const { format, width, height } = await image.metadata();
  // PNG files are signatures and drawings: small, and worse when compressed.
  if (format !== "jpeg" || Math.max(width, height) <= DOCUMENT_PIXELS)
    return { bytes, width, height };
  const { data, info } = await image
    .rotate()
    .resize({ width: DOCUMENT_PIXELS, height: DOCUMENT_PIXELS, fit: "inside" })
    .jpeg({ quality: 80 })
    .toBuffer({ resolveWithObject: true });
  return { bytes: data, width: info.width, height: info.height };
}
