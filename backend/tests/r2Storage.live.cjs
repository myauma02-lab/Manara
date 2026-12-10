// Explicit integration smoke test. Run only in a standalone candidate image
// with the R2 test configuration; this script intentionally writes dummy
// objects and removes precisely those objects, never an existing record.
const { S3Client, PutObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const { createHash } = require("node:crypto");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { assertR2Configuration, storeR2File, authorizedMediaUrl, removeR2Upload, publishedMediaUrl } =
  require("../dist/src/services/r2Storage");

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=",
  "base64"
);
// A small syntactically valid PDF containing no real user data.
function testPdf() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Contents 4 0 R >>",
    "<< /Length 0 >>\nstream\nendstream",
  ];
  let body = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(body));
    body += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(body);
  body += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body);
}
const sha256 = buffer => createHash("sha256").update(buffer).digest("hex");

async function fetchVerified(url, expected, mime) {
  const response = await fetch(url, {
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(30000),
    headers: { "Cache-Control": "no-cache" },
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP_${response.status}`);
  }
  if (response.headers.get("content-type")?.split(";")[0] !== mime) {
    await response.body?.cancel();
    throw new Error("WRONG_CONTENT_TYPE");
  }
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > expected.length) throw new Error("WRONG_CONTENT_LENGTH");
    hash.update(chunk);
  }
  if (bytes !== expected.length || hash.digest("hex") !== sha256(expected)) throw new Error("CHECKSUM_MISMATCH");
}

async function checkAnonymousDenied(signedUrl, expected, mime) {
  // Positive control: prove the exact object exists and bytes match with auth.
  await fetchVerified(signedUrl, expected, mime);
  const unsigned = new URL(signedUrl);
  if (!unsigned.searchParams.has("X-Amz-Signature") || !unsigned.searchParams.has("X-Amz-Credential")) {
    throw new Error("WRONG_GATEWAY");
  }
  // Strip only SigV4 parameters; keep non-auth operation parameters such as x-id.
  for (const name of [...unsigned.searchParams.keys()]) {
    if (/^x-amz-/i.test(name)) unsigned.searchParams.delete(name);
  }
  async function denied(url) {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30000) });
    if (response.status === 400) {
      const body = await response.text();
      const code = body.match(/<Code>\s*([a-zA-Z0-9]+)\s*<\/Code>/)?.[1] || "";
      // A signed request to the identical path just returned the correct bytes.
      // An unsigned S3 InvalidArgument/InvalidRequest response is a rejection,
      // not evidence of a missing object. Never accept an arbitrary 400, HTML,
      // or a successful anonymous response.
      if (!/^(InvalidArgument|InvalidRequest|Unauthorized|AccessDenied|MissingAuthenticationToken)$/.test(code)) {
        console.error(`Respons anonim HTTP 400 tidak dikenali (kode S3: ${code || "tidak tersedia"}).`);
        throw new Error("UNEXPECTED_ANONYMOUS_HTTP_400");
      }
      return `400 (${code}, permintaan tanpa tanda tangan ditolak)`;
    }
    await response.body?.cancel();
    if (![401, 403, 404].includes(response.status)) throw new Error(`UNEXPECTED_ANONYMOUS_HTTP_${response.status}`);
    return String(response.status);
  }
  const result = await denied(unsigned);
  // A completely query-free anonymous URL must also refuse access.
  if (unsigned.search) {
    unsigned.search = "";
    await denied(unsigned);
  }
  return result;
}

async function checkNotOnPublicDomain(key) {
  const base = process.env.R2_PUBLIC_BASE_URL.replace(/\/$/, "");
  const response = await fetch(`${base}/${key}`, { redirect: "error", signal: AbortSignal.timeout(30000) });
  await response.body?.cancel();
  if (![401, 403, 404].includes(response.status)) throw new Error(`UNEXPECTED_ANONYMOUS_HTTP_${response.status}`);
}

function safeError(error) {
  const status = error?.$metadata?.httpStatusCode;
  if (typeof status === "number") return `HTTP_${status}`;
  if (typeof error?.message === "string" && /^(?:HTTP_[0-9]+|WRONG_CONTENT_TYPE|WRONG_CONTENT_LENGTH|CHECKSUM_MISMATCH|UNEXPECTED_ANONYMOUS_HTTP_[0-9]+|WRONG_BUCKET|WRONG_PROVIDER|WRONG_RATIO|WRONG_PRIVATE_REF|WRONG_GATEWAY|CLEANUP_NOT_CONFIRMED)$/.test(error.message)) return error.message;
  return String(error?.name || "Error").replace(/[^a-zA-Z0-9_]/g, "").slice(0, 60);
}

async function main() {
  if (process.env.STORAGE_PROVIDER !== "r2") throw new Error("WRONG_PROVIDER");
  assertR2Configuration();
  const { R2_ENDPOINT, R2_PUBLIC_BUCKET, R2_PRIVATE_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY } = process.env;
  if (R2_PUBLIC_BUCKET !== "manara-public-media" || R2_PRIVATE_BUCKET !== "manara-private-documents") {
    throw new Error("WRONG_BUCKET");
  }
  const endpoint = R2_ENDPOINT.replace(/\/$/, "");
  const verifier = new S3Client({
    endpoint, region: "auto", forcePathStyle: true,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
    requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED",
  });
  const dir = await mkdtemp(join(tmpdir(), "manara-r2-live-"));
  const uploads = new Map();
  const originalSend = S3Client.prototype.send;
  // Record only the unique test keys attempted by the real adapter. Capture
  // before sending so a network interruption during PUT still allows cleanup.
  S3Client.prototype.send = function(command, ...args) {
    if (command instanceof PutObjectCommand) {
      const { Bucket, Key } = command.input;
      const visibility = Bucket === R2_PRIVATE_BUCKET ? "private" : Bucket === R2_PUBLIC_BUCKET ? "public" : null;
      if (!visibility || !/^(?:library|applications|publications\/pdf)\/[0-9a-f-]{36}\.(?:png|pdf)$/.test(Key)) throw new Error("WRONG_BUCKET");
      uploads.set(Key, { bucket: Bucket, filename: `r2:${visibility}:${Key}` });
    }
    return originalSend.call(this, command, ...args);
  };
  let stage = "persiapan";
  let failed = false;
  try {
    const imageFile = join(dir, "fixture.png");
    const pdfFile = join(dir, "fixture.pdf");
    const pdf = testPdf();
    await writeFile(imageFile, png, { mode: 0o600 });
    await writeFile(pdfFile, pdf, { mode: 0o600 });

    stage = "upload gambar publik dan akses custom domain";
    const publicImage = await storeR2File(imageFile, "image/png", "library");
    if (publicImage.r2CoverRatio !== 1) throw new Error("WRONG_RATIO");
    await fetchVerified(publicImage.path, png, "image/png");
    console.log("PASS: upload gambar publik, custom domain, Content-Type, SHA-256, rasio");

    stage = "upload dokumen CV privat";
    const cv = await storeR2File(pdfFile, "application/pdf", "applications");
    if (!cv.path.startsWith("r2://private/applications/")) throw new Error("WRONG_PRIVATE_REF");
    const cvKey = cv.path.slice("r2://private/".length);
    const denied = await checkAnonymousDenied(await authorizedMediaUrl(cv.path, ["applications"]), pdf, "application/pdf");
    await checkNotOnPublicDomain(cvKey);
    console.log(`PASS: CV privat menolak akses anonim HTTP ${denied}; signed URL dan SHA-256 cocok`);

    stage = "upload naskah privat";
    const manuscript = await storeR2File(pdfFile, "application/pdf", "publications/pdf");
    if (!manuscript.path.startsWith("r2://private/publications/pdf/")) throw new Error("WRONG_PRIVATE_REF");
    const manuscriptKey = manuscript.path.slice("r2://private/".length);
    const manuscriptDenied = await checkAnonymousDenied(await authorizedMediaUrl(manuscript.path, ["publications/pdf"]), pdf, "application/pdf");
    await checkNotOnPublicDomain(manuscriptKey);
    if (publishedMediaUrl(manuscript.path) !== `https://api.manarainstitute.id/api/media/published/${manuscriptKey}`) throw new Error("WRONG_GATEWAY");
    console.log(`PASS: PDF naskah privat menolak akses anonim HTTP ${manuscriptDenied}; signed URL dan SHA-256 cocok`);
  } catch (error) {
    failed = true;
    console.error(`GAGAL: ${stage}; ${safeError(error)}`);
  } finally {
    S3Client.prototype.send = originalSend;
    // Delete and confirm absence of only the objects generated in this run.
    for (const [key, { bucket, filename }] of uploads) {
      try {
        await removeR2Upload(filename);
        let absent = false;
        try { await verifier.send(new HeadObjectCommand({ Bucket: bucket, Key: key })); }
        catch (error) { absent = error?.$metadata?.httpStatusCode === 404 || error?.name === "NotFound"; }
        if (!absent) throw new Error("CLEANUP_NOT_CONFIRMED");
      } catch (error) {
        failed = true;
        console.error(`GAGAL CLEANUP objek uji ${bucket}/${key}: ${safeError(error)}`);
      }
    }
    verifier.destroy();
    await rm(dir, { recursive: true, force: true });
  }
  if (failed) process.exitCode = 1;
  else {
    console.log(`PASS: ${uploads.size} objek dummy dibersihkan dari R2`);
    console.log("C05 R2 BERHASIL — database dan container produksi tidak disentuh");
  }
}

main().catch(error => {
  console.error(`BERHENTI: ${safeError(error)}`);
  process.exitCode = 1;
});
