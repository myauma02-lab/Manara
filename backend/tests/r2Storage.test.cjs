const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, writeFile, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { S3Client, PutObjectCommand, DeleteObjectCommand } = require("@aws-sdk/client-s3");

// Test credentials are synthetic. S3 writes are mocked and signing is local;
// this suite does not connect to R2, Cloudinary or PostgreSQL.
Object.assign(process.env, {
  STORAGE_PROVIDER: "cloudinary",
  R2_ENDPOINT: "https://00000000000000000000000000000000.r2.cloudflarestorage.com",
  R2_ACCESS_KEY_ID: "test-key",
  R2_SECRET_ACCESS_KEY: "test-secret",
  R2_PUBLIC_BUCKET: "public-test",
  R2_PRIVATE_BUCKET: "private-test",
  R2_PUBLIC_BASE_URL: "https://media.manarainstitute.id",
});
const r2 = require("../dist/src/services/r2Storage");
const presentation = require("../dist/src/services/mediaPresentation");
const id = "00000000-0000-4000-8000-000000000001";

test("legacy URL remains unchanged; private location never leaks into public publication URL", async () => {
  const legacy = "https://res.cloudinary.com/example/image/upload/example.jpg";
  assert.equal(await r2.authorizedMediaUrl(legacy, ["applications"]), legacy);
  assert.equal(r2.publishedMediaUrl(legacy), legacy);
  const ref = `r2://private/publications/cover/${id}.jpg`;
  const record = { coverImage: ref, pdfUrl: null };
  const publicRecord = await presentation.presentPublicationMedia(record, "public");
  assert.equal(publicRecord.coverImage, `https://api.manarainstitute.id/api/media/published/publications/cover/${id}.jpg`);
  assert.equal(record.coverImage, ref);
});

test("private references are scoped; authorized URLs expire after 300 seconds", async () => {
  const cv = `r2://private/applications/${id}.pdf`;
  assert.throws(() => r2.publishedMediaUrl(cv));
  await assert.rejects(() => r2.authorizedMediaUrl(cv, ["finance/attachments"]));
  await assert.rejects(() => r2.authorizedMediaUrl("r2://private/applications/../secret.pdf", ["applications"]));
  const signed = new URL(await r2.authorizedMediaUrl(cv, ["applications"]));
  assert.equal(signed.hostname, "00000000000000000000000000000000.r2.cloudflarestorage.com");
  assert.equal(signed.pathname, `/private-test/applications/${id}.pdf`);
  assert.equal(signed.searchParams.get("X-Amz-Expires"), "300");
  assert.ok(signed.searchParams.has("X-Amz-Signature"));
});

test("upload chooses correct bucket, validates binary type, captures image ratio and supports cleanup", async () => {
  const dir = await mkdtemp(join(tmpdir(), "manara-r2-test-"));
  const oldSend = S3Client.prototype.send;
  const inputs = [];
  S3Client.prototype.send = async function(command) {
    assert.ok(command instanceof PutObjectCommand || command instanceof DeleteObjectCommand);
    if (command.input.Body) {
      // Consume the stream before returning; no network request.
      for await (const _chunk of command.input.Body) { /* no-op */ }
    }
    inputs.push(command.input);
    return {};
  };
  try {
    const png = join(dir, "image");
    const pdf = join(dir, "pdf");
    await writeFile(png, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH9sAAAAASUVORK5CYII=", "base64"));
    await writeFile(pdf, "%PDF-1.4\n%%EOF\n");
    const photo = await r2.storeR2File(png, "image/png", "founders");
    assert.match(photo.path, /^https:\/\/media\.manarainstitute\.id\/founders\//);
    assert.equal(photo.r2CoverRatio, 1);
    assert.equal(inputs[0].Bucket, "public-test");
    const doc = await r2.storeR2File(pdf, "application/pdf", "applications");
    assert.match(doc.path, /^r2:\/\/private\/applications\//);
    assert.equal(inputs[1].Bucket, "private-test");
    assert.equal(inputs[1].ContentDisposition, "attachment");
    assert.equal(inputs[1].CacheControl, "private, no-store");
    await r2.removeR2Upload(doc.filename);
    assert.equal(inputs[2].Bucket, "private-test");
    await assert.rejects(() => r2.storeR2File(pdf, "image/png", "founders"));
    assert.equal(inputs.length, 3);
  } finally {
    S3Client.prototype.send = oldSend;
    await rm(dir, { recursive: true, force: true });
  }
});

test("public media gateway only redirects an exact reference to a published record", async () => {
  const modulePath = require.resolve("../dist/src/utils/prisma");
  const calls = [];
  const key = `publications/cover/${id}.jpg`;
  const exactReference = `r2://private/${key}`;
  let publish = false;
  const originalModule = require.cache[modulePath];
  const stub = {
    publication: {
      findFirst: async args => {
        calls.push(args.where);
        return publish && args.where.status === "PUBLISHED" && args.where.coverImage === exactReference ? { id: "pub" } : null;
      },
    },
    publicationVersion: {
      findFirst: async args => {
        calls.push(args.where);
        assert.equal(args.where.isPublished, true);
        assert.equal(args.where.publication.status, "PUBLISHED");
        return null;
      },
    },
    infoItem: { findFirst: async () => null },
  };
  require.cache[modulePath] = { id: modulePath, filename: modulePath, loaded: true, exports: { prisma: stub } };
  const routerPath = require.resolve("../dist/src/routes/media");
  try {
    const router = require(routerPath).default;
    const handler = router.stack.find(layer => layer.route?.path === "/published/*").route.stack[0].handle;
    const request = async key => {
      const res = {
        statusCode: 200, headers: {},
        set(k, v) { this.headers[k] = v; return this; },
        status(code) { this.statusCode = code; return this; },
        json(body) { this.body = body; return this; },
        redirect(code, location) { this.statusCode = code; this.location = location; return this; },
      };
      await handler({ params: { 0: key } }, res);
      return res;
    };
    const privateDoc = await request(`applications/${id}.pdf`);
    assert.equal(privateDoc.statusCode, 404);
    assert.equal(calls.length, 0);
    assert.equal((await request(key)).statusCode, 404);
    publish = true;
    const published = await request(key);
    assert.equal(published.statusCode, 302);
    assert.equal(published.headers["Cache-Control"], "private, no-store");
    assert.equal(new URL(published.location).pathname, `/private-test/${key}`);
  } finally {
    delete require.cache[routerPath];
    if (originalModule) require.cache[modulePath] = originalModule;
    else delete require.cache[modulePath];
  }
});
