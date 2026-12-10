// C06 only: read a consistent inventory of Supabase references and copy
// their delivery bytes to R2. No database updates, no Cloudinary deletes.
// The manifest contains private URLs/row IDs: keep it outside Git, mode 600.
const { PrismaClient, Prisma } = require("@prisma/client");
const { S3Client, PutObjectCommand, HeadObjectCommand } = require("@aws-sdk/client-s3");
const { createHash, randomUUID } = require("node:crypto");
const { createReadStream, createWriteStream } = require("node:fs");
const { mkdtemp, open, rm, writeFile, rename, lstat } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { imageSizeFromFile } = require("image-size/fromFile");
const { assertR2Configuration, authorizedMediaUrl, privateMediaReference } = require("../dist/src/services/r2Storage");

const EXPECTED = { references: 34, unique: 32, public: 27, private: 5 };
const MAX_BYTES = 100 * 1024 * 1024;
const outputDir = "/migration-out";
const sha256 = value => createHash("sha256").update(value).digest("hex");
const ident = name => '"' + name.replace(/"/g, '""') + '"';
const literal = value => "'" + value.replace(/'/g, "''") + "'";
const isCloudinary = value => typeof value === "string" && /cloudinary\.com/i.test(value);
const refSort = (a, b) => (a.table + "|" + a.id + "|" + a.field).localeCompare(b.table + "|" + b.id + "|" + b.field);

class CopyError extends Error {
  constructor(code) { super(code); this.code = code; }
}
const reject = code => { throw new CopyError(code); };
function safeError(error) {
  if (error instanceof CopyError) return error.code;
  if (typeof error?.$metadata?.httpStatusCode === "number") return `R2_HTTP_${error.$metadata.httpStatusCode}`;
  const code = error?.code || error?.name || "Error";
  return String(code).replace(/[^A-Za-z0-9_]/g, "").slice(0, 60);
}

function sourceUrl(value) {
  let url;
  try { url = new URL(value); } catch { reject("URL_SOURCE_INVALID"); }
  if (url.protocol !== "https:" || url.hostname !== "res.cloudinary.com" ||
      url.port || url.username || url.password || url.hash || !/^\/[^/]+\/(?:image|raw|video)\//.test(url.pathname)) reject("URL_SOURCE_NOT_ALLOWED");
  return url.href;
}

async function inventory(prisma) {
  return prisma.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
    const [identity] = await tx.$queryRaw`SELECT current_database() AS db, current_user AS role, current_setting('transaction_read_only') AS ro`;
    if (identity.db !== "postgres" || identity.role !== "manara_app" || identity.ro !== "on") reject("SOURCE_DATABASE_IDENTITY_INVALID");
    const refs = [];
    function add(table, id, field, value, access, namespace, kind, status = null) {
      if (!isCloudinary(value)) return;
      sourceUrl(value);
      refs.push({ table, id, field, oldUrl: value, access, namespace, kind, status });
    }
    for (const r of await tx.application.findMany({select:{id:true,cvUrl:true}})) {
      add("applications", r.id, "cvUrl", r.cvUrl, "private", "applications", "cv");
    }
    for (const r of await tx.founder.findMany({select:{id:true,photo:true}})) {
      add("founders", r.id, "photo", r.photo, "public", "founders", "image");
    }
    for (const r of await tx.fellow.findMany({select:{id:true,photo:true}})) {
      add("fellows", r.id, "photo", r.photo, "public", "fellows", "image");
    }
    for (const r of await tx.siteSetting.findMany({where:{value:{contains:"cloudinary.com",mode:"insensitive"}},select:{id:true,key:true,value:true}})) {
      if (!r.key.startsWith("hero_bg_")) reject("UNREVIEWED_SETTING_REFERENCE");
      add("site_settings", r.id, "value", r.value, "public", "hero-backgrounds", "image");
    }
    for (const r of await tx.infoItem.findMany({select:{id:true,coverImage:true,fileUrl:true,status:true}})) {
      const access = r.status === "PUBLISHED" ? "public" : "private";
      add("info_items", r.id, "coverImage", r.coverImage, access, "info/cover", "image", r.status);
      add("info_items", r.id, "fileUrl", r.fileUrl, access, "info/pdf", "pdf", r.status);
    }
    for (const r of await tx.publication.findMany({select:{id:true,coverImage:true,pdfUrl:true,status:true}})) {
      const access = r.status === "PUBLISHED" ? "public" : "private";
      add("publications", r.id, "coverImage", r.coverImage, access, "publications/cover", "image", r.status);
      add("publications", r.id, "pdfUrl", r.pdfUrl, access, "publications/pdf", "pdf", r.status);
    }
    for (const r of await tx.publicationVersion.findMany({select:{
      id:true,coverImage:true,pdfUrl:true,isPublished:true,
      publication:{select:{status:true}},
    }})) {
      const access = r.isPublished && r.publication.status === "PUBLISHED" ? "public" : "private";
      const status = `${r.publication.status}/${r.isPublished ? "PUBLISHED" : "DRAFT"}`;
      add("publication_versions", r.id, "coverImage", r.coverImage, access, "publications/cover", "image", status);
      add("publication_versions", r.id, "pdfUrl", r.pdfUrl, access, "publications/pdf", "pdf", status);
    }
    // Match the earlier all-column audit. Any new/embedded URL not enumerated
    // above needs a reviewed mapping before copying anything.
    const columns = await tx.$queryRaw`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema='public' AND table_name <> '_prisma_migrations'
        AND data_type IN ('text','character varying','json','jsonb','ARRAY')
      ORDER BY table_name, column_name`;
    if (!columns.length) reject("SOURCE_COLUMNS_NOT_FOUND");
    const union = columns.map(col => `SELECT ${literal(col.table_name)} AS t, ${literal(col.column_name)} AS f, count(*)::int AS n
      FROM public.${ident(col.table_name)} WHERE ${ident(col.column_name)}::text ILIKE '%cloudinary.com%' HAVING count(*) > 0`).join(" UNION ALL ");
    const observed = await tx.$queryRawUnsafe(union);
    const known = new Map();
    for (const r of refs) {
      const k = r.table + "." + r.field;
      known.set(k, (known.get(k) || 0) + 1);
    }
    if (observed.length !== known.size || observed.some(r => known.get(r.t + "." + r.f) !== r.n)) reject("UNREVIEWED_CLOUDINARY_REFERENCES");
    return refs.sort(refSort);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 120000, maxWait: 15000 });
}

function makePlan(refs, expected = EXPECTED) {
  const groups = new Map();
  for (const r of refs) {
    const group = groups.get(r.oldUrl) || { oldUrl: r.oldUrl, access: r.access, namespace: r.namespace, kind: r.kind, references: [] };
    if (group.access !== r.access || group.kind !== r.kind ||
        (group.access === "private" && group.namespace !== r.namespace)) reject("SHARED_URL_ACCESS_OR_TYPE_CONFLICT");
    group.references.push({table:r.table,id:r.id,field:r.field,status:r.status});
    groups.set(r.oldUrl, group);
  }
  const objects = [...groups.values()];
  const counts = { references: refs.length, unique: objects.length,
    public: objects.filter(o => o.access === "public").length,
    private: objects.filter(o => o.access === "private").length };
  console.log(`Inventaris final: ${counts.references} referensi, ${counts.unique} URL unik, ${counts.public} publik, ${counts.private} privat`);
  if (Object.keys(expected).some(key => counts[key] !== expected[key])) reject("INVENTORY_CHANGED_REVIEW_BEFORE_COPY");
  return { counts, objects };
}

async function cloudinaryResponse(initial) {
  let url = sourceUrl(initial);
  for (let i = 0; i < 3; i++) {
    const response = await fetch(url, {
      redirect:"manual", signal:AbortSignal.timeout(120000),
      headers: { Accept: "image/jpeg,image/png,image/webp,image/gif,application/pdf,application/octet-stream,*/*;q=0.5" },
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) reject("CLOUDINARY_REDIRECT_INVALID");
      url = sourceUrl(new URL(location, url).href);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      reject(`CLOUDINARY_HTTP_${response.status}`);
    }
    if (!response.body) reject("CLOUDINARY_EMPTY_BODY");
    return response;
  }
  reject("CLOUDINARY_REDIRECT_LIMIT");
}

async function downloadSource(url, file) {
  const response = await cloudinaryResponse(url);
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_BYTES) { await response.body.cancel(); reject("FILE_TOO_LARGE"); }
  const digest = createHash("sha256");
  let size = 0;
  const meter = new Transform({transform(chunk,_encoding,cb) {
    size += chunk.length;
    if (size > MAX_BYTES) return cb(new CopyError("FILE_TOO_LARGE"));
    digest.update(chunk);
    cb(null,chunk);
  }});
  await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(file,{mode:0o600,flags:"wx"}));
  if (!size) reject("FILE_EMPTY");
  return { size, hash:digest.digest("hex"), sourceMime:response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || "" };
}

async function identify(file, kind, sourceMime, originalUrl) {
  if (kind === "image") {
    let image;
    try { image = await imageSizeFromFile(file); } catch { reject("SOURCE_IMAGE_INVALID"); }
    const types = {jpg:["jpg","image/jpeg"],jpeg:["jpg","image/jpeg"],png:["png","image/png"],webp:["webp","image/webp"],gif:["gif","image/gif"]};
    const detected = types[image.type];
    if (!detected || !image.width || !image.height) reject("SOURCE_IMAGE_FORMAT_UNSUPPORTED");
    return { ext:detected[0], mime:detected[1], ratio:image.width / image.height };
  }
  const handle = await open(file,"r");
  const bytes = Buffer.alloc(1024);
  let read;
  try { ({bytesRead:read} = await handle.read(bytes,0,bytes.length,0)); } finally { await handle.close(); }
  const header = bytes.subarray(0,read);
  if (header.includes(Buffer.from("%PDF-"))) return {ext:"pdf",mime:"application/pdf"};
  if (kind === "cv") {
    if (header.subarray(0,8).equals(Buffer.from("d0cf11e0a1b11ae1","hex"))) return {ext:"doc",mime:"application/msword"};
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    if (header.subarray(0,4).equals(Buffer.from("504b0304","hex")) &&
        (sourceMime === docx || /\.docx$/i.test(new URL(originalUrl).pathname))) return {ext:"docx",mime:docx};
  }
  reject("SOURCE_DOCUMENT_FORMAT_INVALID");
}

async function verifyDownload(url, object) {
  const response = await fetch(url,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(120000),
    headers:{"Cache-Control":"no-cache"}});
  if (!response.ok) { await response.body?.cancel(); reject(`DESTINATION_HTTP_${response.status}`); }
  if (!response.body || response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== object.mime) {
    await response.body?.cancel(); reject("DESTINATION_MIME_MISMATCH");
  }
  const digest = createHash("sha256");
  let size=0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > object.size) reject("DESTINATION_SIZE_MISMATCH");
    digest.update(chunk);
  }
  if (size !== object.size || digest.digest("hex") !== object.hash) reject("DESTINATION_CHECKSUM_MISMATCH");
}

async function createOrVerify(client, bucket, key, file, object) {
  const body = createReadStream(file);
  try {
    await client.send(new PutObjectCommand({
      Bucket:bucket, Key:key, Body:body, ContentLength:object.size, ContentType:object.mime, IfNoneMatch:"*",
      CacheControl:object.access === "private" ? "private, no-store" : "public, max-age=31536000, immutable",
      Metadata:{sha256:object.hash},
      ...(object.kind === "cv" ? {ContentDisposition:"attachment"} : {}),
    }));
  } catch(error) {
    if (error?.$metadata?.httpStatusCode !== 412) throw error;
    // Previous verified copy or a retry after an interrupted PUT: do not overwrite.
  } finally { body.destroy(); }
  const head = await client.send(new HeadObjectCommand({Bucket:bucket,Key:key}));
  if (head.ContentLength !== object.size || head.ContentType !== object.mime ||
      head.Metadata?.sha256 !== object.hash) reject("DESTINATION_OBJECT_CONFLICT");
}

async function saveManifest(manifest, first = false) {
  const file = join(outputDir, "manifest.json");
  if (first) {
    await writeFile(file, JSON.stringify(manifest,null,2)+"\n",{mode:0o600,flag:"wx"});
  } else {
    const temp = join(outputDir, ".manifest-" + randomUUID());
    await writeFile(temp, JSON.stringify(manifest,null,2)+"\n",{mode:0o600,flag:"wx"});
    await rename(temp,file);
  }
}

async function main() {
  process.umask(0o077);
  if (process.env.STORAGE_PROVIDER !== "r2") reject("WRONG_STORAGE_PROVIDER");
  assertR2Configuration();
  const { DATABASE_URL, R2_ENDPOINT, R2_PUBLIC_BUCKET, R2_PRIVATE_BUCKET, R2_PUBLIC_BASE_URL,
    R2_ACCESS_KEY_ID,R2_SECRET_ACCESS_KEY } = process.env;
  let dbUrl;
  try { dbUrl = new URL(DATABASE_URL); } catch { reject("DATABASE_CONFIGURATION_INVALID"); }
  if (!dbUrl.hostname.endsWith(".pooler.supabase.com") || dbUrl.pathname !== "/postgres" ||
      !decodeURIComponent(dbUrl.username).startsWith("manara_app.")) reject("DATABASE_CONFIGURATION_INVALID");
  if (R2_PUBLIC_BUCKET !== "manara-public-media" || R2_PRIVATE_BUCKET !== "manara-private-documents") reject("WRONG_BUCKETS");
  const out = await lstat(outputDir);
  if (!out.isDirectory() || out.isSymbolicLink() || (out.mode & 0o077) !== 0) reject("OUTPUT_DIR_NOT_PRIVATE");
  const client = new S3Client({ endpoint:R2_ENDPOINT.replace(/\/$/,""),region:"auto",forcePathStyle:true,
    credentials:{accessKeyId:R2_ACCESS_KEY_ID,secretAccessKey:R2_SECRET_ACCESS_KEY},
    requestChecksumCalculation:"WHEN_REQUIRED",responseChecksumValidation:"WHEN_REQUIRED"});
  const prisma = new PrismaClient();
  let manifest;
  let stage="inventaris";
  try {
    const refs = await inventory(prisma);
    const plan = makePlan(refs);
    manifest = {version:1,startedAt:new Date().toISOString(),counts:plan.counts,
      inventorySha256:sha256(JSON.stringify(refs)),complete:false,references:refs,objects:[]};
    await saveManifest(manifest,true);
    for (const [index,group] of plan.objects.entries()) {
      stage=`file ${index+1}/${plan.objects.length} (${group.access}/${group.kind})`;
      const dir = await mkdtemp(join(tmpdir(),"manara-r2-copy-"));
      const file = join(dir,"payload");
      try {
        const download = await downloadSource(group.oldUrl,file);
        const type = await identify(file,group.kind,download.sourceMime,group.oldUrl);
        const object = {...group,...download,...type};
        const prefix = group.access === "private" ? group.namespace : "legacy";
        const key = `${prefix}/${sha256(group.oldUrl+"\0"+object.hash)}.${object.ext}`;
        const bucket = group.access === "private" ? R2_PRIVATE_BUCKET : R2_PUBLIC_BUCKET;
        const reference = group.access === "private" ? privateMediaReference(key) : R2_PUBLIC_BASE_URL.replace(/\/$/,"") + "/" + key;
        if (!reference) reject("PRIVATE_REFERENCE_INVALID");
        await createOrVerify(client,bucket,key,file,object);
        const delivery = group.access === "private" ? await authorizedMediaUrl(reference,[group.namespace]) : reference;
        await verifyDownload(delivery,object);
        if (group.access === "private") {
          const unsignedPublic = await fetch(R2_PUBLIC_BASE_URL.replace(/\/$/,"")+"/"+key,{redirect:"error",signal:AbortSignal.timeout(30000)});
          await unsignedPublic.body?.cancel();
          if (![401,403,404].includes(unsignedPublic.status)) reject("PRIVATE_FILE_VISIBLE_OR_PUBLIC_DOMAIN_UNEXPECTED");
        }
        manifest.objects.push({oldUrl:group.oldUrl,access:group.access,namespace:group.namespace,kind:group.kind,
          bucket,key,newReference:reference,size:object.size,sha256:object.hash,mime:object.mime,
          ...(object.ratio ? {ratio:object.ratio} : {}),references:group.references});
        await saveManifest(manifest);
        console.log(`PASS: ${stage}, ${object.size} byte, SHA-256 cocok`);
      } finally { await rm(dir,{recursive:true,force:true}); }
    }
    stage="verifikasi ulang inventaris";
    const after = await inventory(prisma);
    if (sha256(JSON.stringify(after)) !== manifest.inventorySha256) reject("INVENTORY_CHANGED_DURING_COPY");
    manifest.complete = true;
    manifest.finishedAt = new Date().toISOString();
    await saveManifest(manifest);
    console.log(`C06 COPY BERHASIL: ${manifest.objects.length} file diverifikasi; URL database belum diubah.`);
    console.log("Manifest disimpan di direktori migration-out (jangan bagikan isinya).");
  } catch(error) {
    console.error(`BERHENTI: ${stage}; ${safeError(error)}`);
    if (manifest) console.log(`Salinan terverifikasi yang tercatat: ${manifest.objects.length}; tidak ada perubahan database.`);
    process.exitCode=1;
  } finally { await prisma.$disconnect(); client.destroy(); }
}

module.exports = { makePlan, sourceUrl, identify, createOrVerify, inventory, downloadSource, verifyDownload };
if (require.main === module) {
  main().catch(error => { console.error(`BERHENTI: ${safeError(error)}`); process.exitCode=1; });
}
