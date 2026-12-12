import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, open, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import type { StorageEngine } from "multer";
import { AppError } from "../middleware/errorHandler";

// image-size exposes fromFile through a package subpath; keep CommonJS and
// the project's existing TypeScript module resolution unchanged.
const { imageSizeFromFile } = require("image-size/fromFile") as {
  imageSizeFromFile(path: string): Promise<{ width?: number; height?: number; type?: string }>;
};

const publicPrefixes = ["articles", "fellows", "founders", "library", "projects", "hero-backgrounds"] as const;
const privatePrefixes = ["publications/cover", "publications/pdf", "info/cover", "info/pdf", "applications", "finance/attachments", "academy/covers", "academy/downloads"] as const;
type PublicPrefix = (typeof publicPrefixes)[number];
type PrivatePrefix = (typeof privatePrefixes)[number];
export type MediaPrefix = PublicPrefix | PrivatePrefix;
const privateRefPrefix = "r2://private/";
const identifier = "[0-9a-f-]{36}|[0-9a-f]{64}";
const extensions = "jpg|jpeg|png|webp|gif|pdf|doc|docx";
const keyPattern = (prefixes: readonly string[]) => new RegExp(
  `^(?:${prefixes.join("|")})/(?:${identifier})\\.(?:${extensions})$`
);
const privateKeyPattern = keyPattern(privatePrefixes);
const publicKeyPattern = keyPattern(publicPrefixes);
const publishablePrefixes = ["publications/cover", "publications/pdf", "info/cover", "info/pdf"] as const;
export const PUBLISHED_PREFIXES = publishablePrefixes;

export function storageProvider(): "cloudinary" | "r2" {
  const provider = process.env.STORAGE_PROVIDER || "cloudinary";
  if (provider !== "cloudinary" && provider !== "r2") throw new Error("STORAGE_PROVIDER tidak valid");
  return provider;
}

let client: S3Client | undefined;
function httpsOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && value.replace(/\/$/, "") === parsed.origin ? parsed.origin : null;
  } catch {
    return null;
  }
}

function configuration() {
  const { R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_PUBLIC_BUCKET, R2_PRIVATE_BUCKET, R2_PUBLIC_BASE_URL } = process.env;
  const endpoint = R2_ENDPOINT?.replace(/\/$/, "");
  const base = httpsOrigin(R2_PUBLIC_BASE_URL);
  if (!endpoint || !/^https:\/\/[a-fA-F0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint) ||
      !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_PUBLIC_BUCKET || !R2_PRIVATE_BUCKET ||
      R2_PUBLIC_BUCKET === R2_PRIVATE_BUCKET || !base) {
    throw new AppError("Konfigurasi storage R2 belum valid", 503);
  }
  if (!client) client = new S3Client({
    endpoint,
    region: "auto",
    forcePathStyle: true,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return { client, publicBucket: R2_PUBLIC_BUCKET, privateBucket: R2_PRIVATE_BUCKET, publicBase: base };
}

export function assertR2Configuration() {
  if (storageProvider() === "r2") configuration();
  if (process.env.MANARA_PUBLIC_API_ORIGIN && !httpsOrigin(process.env.MANARA_PUBLIC_API_ORIGIN)) {
    throw new AppError("MANARA_PUBLIC_API_ORIGIN harus berupa origin HTTPS", 503);
  }
}

function privateKey(value: string, allowed: readonly string[] = privatePrefixes): string | null {
  if (!value.startsWith("r2://")) return null;
  const key = value.slice(privateRefPrefix.length);
  if (!value.startsWith(privateRefPrefix) || !privateKeyPattern.test(key) ||
      !allowed.some(prefix => key.startsWith(prefix + "/"))) {
    throw new AppError("Referensi media privat tidak valid", 422);
  }
  return key;
}

export function getPublishedPrivateKey(value: string): string | null {
  return privateKey(value, publishablePrefixes);
}

export function privateMediaReference(key: string): string | null {
  return privateKeyPattern.test(key) ? privateRefPrefix + key : null;
}

export async function authorizedMediaUrl(value: string | null | undefined, allowed: readonly PrivatePrefix[]) {
  if (!value) return value;
  const key = privateKey(value, allowed);
  if (!key) return value; // Preserve old Cloudinary/external URLs during migration.
  const { client, privateBucket } = configuration();
  return getSignedUrl(client, new GetObjectCommand({ Bucket: privateBucket, Key: key }), { expiresIn: 300 });
}

export function publishedMediaUrl(value: string | null | undefined) {
  if (!value) return value;
  const key = getPublishedPrivateKey(value);
  if (!key) return value;
  // A stable URL. The gateway checks the current database publication status on
  // each request before issuing a short-lived R2 URL.
  const origin = httpsOrigin(process.env.MANARA_PUBLIC_API_ORIGIN) ?? "https://api.manarainstitute.id";
  return `${origin}/api/media/published/${key}`;
}

const mimeExt: Record<string, string> = {
  "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif",
  "application/pdf": "pdf", "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

async function inspectFile(path: string, mimeType: string) {
  if (!mimeExt[mimeType]) throw new AppError("Format file tidak didukung", 400);
  if (mimeType.startsWith("image/")) {
    try {
      const { width, height, type } = await imageSizeFromFile(path);
      if (!width || !height || !type || (type !== mimeExt[mimeType] && !(type === "jpeg" && mimeType === "image/jpeg"))) throw new Error();
      return width / height;
    } catch { throw new AppError("Gambar tidak valid atau format tidak sesuai", 400); }
  }
  const file = await open(path, "r");
  try {
    const header = Buffer.alloc(1024);
    const { bytesRead } = await file.read(header, 0, header.length, 0);
    const bytes = header.subarray(0, bytesRead);
    const valid = mimeType === "application/pdf" ? bytes.includes(Buffer.from("%PDF-")) :
      mimeType === "application/msword" ? bytes.subarray(0, 8).equals(Buffer.from("d0cf11e0a1b11ae1", "hex")) :
      bytes.subarray(0, 4).equals(Buffer.from("504b0304", "hex"));
    if (!valid) throw new AppError("Isi file tidak sesuai format", 400);
  } finally { await file.close(); }
}

export async function storeR2File(path: string, mimeType: string, prefix: MediaPrefix) {
  const actualMime = mimeType === "application/octet-stream" && prefix === "info/pdf" ? "application/pdf" : mimeType;
  const acceptsType = prefix === "applications" ? !actualMime.startsWith("image/") :
    prefix.endsWith("/pdf") || prefix === "finance/attachments" || prefix === "academy/downloads" ? actualMime === "application/pdf" :
    actualMime.startsWith("image/");
  if (!acceptsType) throw new AppError("Format file tidak sesuai lokasi penyimpanan", 400);
  const ratio = await inspectFile(path, actualMime);
  const { size } = await stat(path);
  if (prefix === "academy/covers" && (!ratio || Math.abs(ratio - 1.5) > 0.01 || !["image/jpeg","image/png","image/webp"].includes(actualMime) || size > 5*1024*1024)) throw new AppError("Cover Academy harus JPEG/PNG/WebP 3:2, maksimal 5 MiB", 422);
  if (prefix === "academy/downloads" && size > 20*1024*1024) throw new AppError("PDF maksimal 20 MiB", 413);
  if (!size) throw new AppError("File kosong", 400);
  const key = `${prefix}/${randomUUID()}.${mimeExt[actualMime]}`;
  const isPrivate = privateKeyPattern.test(key);
  if (!isPrivate && !publicKeyPattern.test(key)) throw new AppError("Lokasi penyimpanan tidak valid", 400);
  const { client, publicBucket, privateBucket, publicBase } = configuration();
  const bucket = isPrivate ? privateBucket : publicBucket;
  const body = createReadStream(path);
  try {
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: key, Body: body, ContentLength: size,
      ContentType: actualMime,
      CacheControl: isPrivate ? "private, no-store" : "public, max-age=31536000, immutable",
      ...(prefix === "applications" || prefix === "finance/attachments" || prefix === "academy/downloads" ? { ContentDisposition: "attachment" } : {}),
    }));
  } catch { throw new AppError("Gagal menyimpan media ke R2", 502); }
  finally { body.destroy(); }
  return {
    path: isPrivate ? privateRefPrefix + key : `${publicBase}/${key}`,
    filename: `r2:${isPrivate ? "private" : "public"}:${key}`,
    size, r2CoverRatio: ratio,
  };
}

export async function removeR2Upload(filename: string) {
  const [provider, visibility, key] = filename.split(":");
  if (provider !== "r2" || !key || (visibility !== "private" && visibility !== "public")) return;
  if (!(visibility === "private" ? privateKeyPattern : publicKeyPattern).test(key)) throw new AppError("ID media tidak valid", 422);
  const { client, publicBucket, privateBucket } = configuration();
  await client.send(new DeleteObjectCommand({ Bucket: visibility === "private" ? privateBucket : publicBucket, Key: key }));
}

export function r2MulterStorage(prefix: MediaPrefix | ((file: Express.Multer.File) => MediaPrefix)): StorageEngine {
  return {
    _handleFile(_req, file, cb) {
      (async () => {
        const dir = await mkdtemp(join(tmpdir(), "manara-r2-"));
        const path = join(dir, "upload");
        try {
          await pipeline(file.stream, createWriteStream(path, { mode: 0o600 }));
          if ((file.stream as typeof file.stream & { truncated?: boolean }).truncated) throw new AppError("Ukuran file melebihi batas", 413);
          return await storeR2File(path, file.mimetype, typeof prefix === "function" ? prefix(file) : prefix);
        } finally { await rm(dir, { recursive: true, force: true }); }
      })().then(info => cb(null, info)).catch(error => cb(error));
    },
    _removeFile(_req, file, cb) {
      removeR2Upload(file.filename).then(() => cb(null)).catch(cb);
    },
  };
}

export function isR2Upload(file: Express.Multer.File) {
  return file.filename?.startsWith("r2:");
}
