import { Router, type Response } from "express";
import { body, query } from "express-validator";
import { prisma } from "../utils/prisma";
import { authenticate, authenticateStaff, requireEditor, requirePublikasi } from "../middleware/auth";
import { uploadPublication } from "../middleware/upload";
import { validate } from "../middleware/validate";
import { AppError } from "../middleware/errorHandler";
import slugify from "slugify";
import { Prisma, type PublicationFormat, type PublicationType } from "@prisma/client";
import { inferFormat, publicationValidation, typeForFormat, uploadedCoverRatio, coverRatioValid } from "../services/publicationFormat";
import { presentPublicationMedia } from "../services/mediaPresentation";
import { publishedMediaUrl } from "../services/r2Storage";

const router = Router();

// Public endpoints read only the published record. Editorial revisions in
// draftData belong to the authenticated CMS endpoints, including when the
// publication itself is already published.
const publicPublicationSelect = {
  id: true,
  type: true,
  format: true,
  department: true,
  slug: true,
  publicationCode: true,
  title: true,
  excerpt: true,
  content: true,
  abstract: true,
  coverImage: true,
  coverRatio: true,
  imageFocusX: true,
  imageFocusY: true,
  status: true,
  isFeatured: true,
  viewCount: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  authorId: true,
  categoryId: true,
  author: { select: { id: true, name: true, avatar: true } },
  category: { select: { id: true, name: true, slug: true, color: true } },
  tags: {
    select: {
      id: true,
      publicationId: true,
      tagId: true,
      tag: { select: { id: true, name: true, slug: true } },
    },
  },
  articleSubtype: true,
  paperSubtype: true,
  authors: true,
  authorAffiliation: true,
  keywords: true,
  topics: true,
  pdfUrl: true,
  attribution: true,
  imageCredit: true,
  argumentSummary: true,
  references: true,
  dataUrl: true,
  attachments: true,
  policyProblem: true,
  decisionMakers: true,
  executiveSummary: true,
  recommendations: true,
  evidence: true,
  policyOptions: true,
  implementationNotes: true,
  seriesNumber: true,
  feedbackUrl: true,
  followUpResearchUrl: true,
  downloadCount: true,
  institutions: true,
  volume: true,
  issue: true,
  year: true,
  doi: true,
  reviewers: true,
  citations: true,
  issn: true,
} satisfies Prisma.PublicationSelect;

function jsonArray(value: unknown): any[] {
  if (Array.isArray(value)) return value;
  if (typeof value !== "string" || !value) return [];
  const parsed = JSON.parse(value);
  if (!Array.isArray(parsed)) throw new Error("Format daftar tidak valid");
  return parsed;
}

function formatData(body: Record<string, any>): Record<string, any> {
  const fields = ["department", "attribution", "imageCredit", "authorAffiliation", "argumentSummary", "dataUrl", "policyProblem", "decisionMakers", "executiveSummary", "evidence", "policyOptions", "implementationNotes", "seriesNumber", "feedbackUrl", "followUpResearchUrl"];
  const data: Record<string, any> = {};
  for (const key of fields) if (body[key] !== undefined) data[key] = body[key] || null;
  for (const key of ["references", "recommendations", "attachments"]) if (body[key] !== undefined) data[key] = jsonArray(body[key]);
  for (const key of ["imageFocusX", "imageFocusY"]) if (body[key] !== undefined) data[key] = body[key] === "" ? null : Number(body[key]);
  return data;
}

function resolvedFormat(body: Record<string, any>): PublicationFormat {
  if (body.format) {
    if (!["EDITORIAL_NOTE", "RESEARCH_PAPER", "PERSPECTIVE", "POLICY_BRIEF", "WORKING_PAPER"].includes(body.format))
      throw new Error("Format publikasi tidak tersedia");
    return body.format as PublicationFormat;
  }
  return inferFormat(body.type as PublicationType, body.articleSubtype, body.paperSubtype);
}

const ALLOWED_PUBLICATION_TOPICS = new Set([
  "Constitutional & Institutional Law", "Legislative & Regulatory Studies", "Administrative & Governance Law", "Economic & Business Law", "Law, Society & Human Rights", "Environmental & Natural Resources Law",
  "Political Institutions & Democracy", "Public Policy & Governance", "Political Economy", "Electoral & Political Behavior", "Civil Society & Social Movements", "Geopolitics & International Relations",
  "Macroeconomics & Monetary Studies", "Fiscal & Public Economics", "Industrial & Structural Transformation", "Development & Inclusive Economics", "Energy & Environmental Economics", "Financial & Investment Studies",
  // Legacy values remain accepted while editors reclassify existing work.
  "Media Studies", "Economic Discourse", "Politic & Social Discourse", "Human Ecology", "Law and Public Policy",
]);

function parsePublicationTopics(value: string): string[] {
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) return [];
  return [...new Set(parsed.filter((topic): topic is string =>
    typeof topic === "string" && ALLOWED_PUBLICATION_TOPICS.has(topic)
  ))];
}

// ── Helper generate slug unik ──
async function makeSlug(title: string, excludeId?: string, db: Pick<Prisma.TransactionClient, "publication"> = prisma): Promise<string> {
  let base = slugify(title, { lower: true, strict: true }).substring(0, 80);
  let slug = base;
  let counter = 1;
  while (true) {
    const existing = await db.publication.findUnique({ where: { slug } });
    if (!existing || existing.id === excludeId) break;
    slug = `${base}-${counter}`;
    counter++;
  }
  return slug;
}

class PublicationRequestError extends AppError {
  constructor(message: string, statusCode: number, readonly fields?: Record<string, string>) {
    super(message, statusCode);
  }
}

function parseDate(value: unknown, field: string, fallback: Date | null): Date | null {
  if (value === undefined || value === null || value === "") return fallback;
  const date = typeof value === "string" ? new Date(value) : null;
  if (!date || Number.isNaN(date.getTime()))
    throw new PublicationRequestError("Tanggal tidak valid", 422, { [field]: "Periksa tanggal" });
  return date;
}

function textList(value: unknown, field: string): string[] {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value) : value;
    if (!Array.isArray(parsed) || parsed.some(item => typeof item !== "string")) throw new Error();
    return parsed.map(item => item.trim()).filter(Boolean);
  } catch {
    throw new PublicationRequestError("Format daftar tidak valid", 422, { [field]: "Periksa daftar" });
  }
}

const workingPaperTextFields = ["title", "excerpt", "department", "abstract", "seriesNumber", "feedbackUrl", "followUpResearchUrl"] as const;
// Only promote editable metadata from a saved draft; identity, status, format,
// slug and file URLs are determined by the publication/version workflow itself.
const stagedMetadataFields = [...workingPaperTextFields, "publishedAt", "authors", "topics", "content", "attribution", "imageCredit", "authorAffiliation", "argumentSummary", "dataUrl", "policyProblem", "decisionMakers", "executiveSummary", "evidence", "policyOptions", "implementationNotes", "references", "recommendations", "attachments", "imageFocusX", "imageFocusY", "keywords", "institutions", "categoryId", "isFeatured", "volume", "issue", "year", "doi", "reviewers", "citations", "issn"] as const;

function workingPaperMetadata(staged: Record<string, any>, body: Record<string, any>): Record<string, any> {
  if (staged.format && staged.format !== "WORKING_PAPER")
    throw new PublicationRequestError("Format draf bukan Working Paper. Simpan kembali format yang benar sebelum menerbitkan versi.", 409);
  const metadata: Record<string, any> = {};
  for (const key of stagedMetadataFields) if (staged[key] !== undefined) metadata[key] = staged[key];
  for (const key of workingPaperTextFields) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "string")
      throw new PublicationRequestError("Metadata tidak valid", 422, { [key]: "Isi dengan teks" });
    metadata[key] = key === "title" ? body[key].trim() : body[key].trim() || null;
  }
  if (body.authors !== undefined) metadata.authors = textList(body.authors, "authors");
  if (body.topics !== undefined) metadata.topics = [...new Set(textList(body.topics, "topics").filter(topic => ALLOWED_PUBLICATION_TOPICS.has(topic)))];
  if (body.publishedAt !== undefined) metadata.publishedAt = body.publishedAt;
  return metadata;
}

// PostgreSQL sequences allocate unique, non-reusable numbers under concurrent requests.
function publicationCodeFamily(type: string, articleSubtype?: string, paperSubtype?: string): string {
  if (type === "ARTICLE") return articleSubtype === "COMMENTARY" ? "COM" : "ART";
  if (type === "JOURNAL") return "JRN";
  switch (paperSubtype) {
    case "POLICY_BRIEF": return "PB";
    case "WORKING_PAPER": return "WP";
    case "RESEARCH_REPORT": return "RR";
    case "WHITE_PAPER": return "WHT";
    case "RESEARCH_NOTE": return "RN";
    default: return "RP";
  }
}

async function nextPublicationCode(type: string, articleSubtype?: string, paperSubtype?: string): Promise<string> {
  const family = publicationCodeFamily(type, articleSubtype, paperSubtype);
  const sequence = `publication_code_seq_${family.toLowerCase()}`;
  const rows = await prisma.$queryRawUnsafe<{ value: bigint }[]>(
    `SELECT nextval('public.${sequence}') AS value`
  );
  return `MNR-${family}-${String(rows[0].value).padStart(4, "0")}`;
}

// ── GET /api/publications ──
router.get("/", async (req, res) => {
  try {
    const {
      type, status, category, search,
      featured, limit = "10", page = "1",
      author,
    } = req.query as any;

    const where: any = {};

    if (type) where.type = type;
    where.status = "PUBLISHED";
    if (featured === "true") where.isFeatured = true;
    if (author) where.authorId = author;

    if (category) {
      where.category = { slug: category };
    }

    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { excerpt: { contains: search, mode: "insensitive" } },
        { abstract: { contains: search, mode: "insensitive" } },
        { content: { contains: search, mode: "insensitive" } },
      ];
    }

    const take = Math.min(parseInt(limit), 50);
    const skip = (parseInt(page) - 1) * take;

    const [data, total] = await Promise.all([
      prisma.publication.findMany({
        where,
        take,
        skip,
        orderBy: [
          { isFeatured: "desc" },
          { publishedAt: "desc" },
          { createdAt: "desc" },
          { id: "asc" },
        ],
        select: publicPublicationSelect,
      }),
      prisma.publication.count({ where }),
    ]);

    res.json({
      success: true,
      data: await Promise.all(data.map(row => presentPublicationMedia(row, "public"))),
      pagination: {
        total,
        page: parseInt(page),
        limit: take,
        pages: Math.ceil(total / take),
      },
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/publications/admin/all ── (opsional filter status)
router.get("/admin/all", authenticate, requirePublikasi, async (req: any, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const { type, format, status, search, limit = "50", page = "1" } = req.query as any;
    const where: any = {};
    if (type) where.type = type;
    if (format) where.format = format;
    if (status) {
      if (!["DRAFT", "REVIEW", "PUBLISHED", "ARCHIVED"].includes(status)) return res.status(400).json({ message: "Status publikasi tidak valid" });
      where.status = status;
    }
    if (req.user.role === "PUBLIKASI_WRITER") where.authorId = req.user.id;
    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
      ];
    }

    const take = Math.min(parseInt(limit), 100);
    const skip = (parseInt(page) - 1) * take;

    const [data, total] = await Promise.all([
      prisma.publication.findMany({
        where,
        take,
        skip,
        orderBy: { updatedAt: "desc" },
        include: {
          author: { select: { id: true, name: true } },
          category: { select: { id: true, name: true, slug: true } },
        },
      }),
      prisma.publication.count({ where }),
    ]);

    res.json({ success: true, data: await Promise.all(data.map(row => presentPublicationMedia(row, "authorized"))), pagination: { total, pages: Math.ceil(total / take) } });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

router.get("/admin/:id", authenticate, requirePublikasi, async (req: any, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const pub = await prisma.publication.findUnique({ where: { id: req.params.id }, include: { versions: { orderBy: { number: "desc" } } } });
    if (!pub || (req.user.role === "PUBLIKASI_WRITER" && pub.authorId !== req.user.id))
      return res.status(404).json({ message: "Publikasi tidak ditemukan" });
    return res.json({ success: true, data: await presentPublicationMedia(pub, "authorized") });
  } catch { return res.status(500).json({ message: "Gagal memuat publikasi" }); }
});

router.post("/:id/versions", authenticate, requirePublikasi,
  uploadPublication.fields([{ name: "cover", maxCount: 1 }, { name: "pdf", maxCount: 1 }]),
  async (req: any, res) => {
    try {
      const files = req.files as any;
      const ratio = await uploadedCoverRatio(files?.cover?.[0]);
      const versionDate = parseDate(req.body.versionDate, "versionDate", new Date())!;
      if (req.body.changeSummary !== undefined && typeof req.body.changeSummary !== "string")
        throw new PublicationRequestError("Ringkasan perubahan tidak valid", 422, { changeSummary: "Isi dengan teks" });
      const version = await prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id}))`;
        const pub = await tx.publication.findUnique({ where: { id: req.params.id } });
        if (!pub || pub.format !== "WORKING_PAPER") throw new PublicationRequestError("Working Paper tidak ditemukan", 404);
        if (req.user.role === "PUBLIKASI_WRITER" && pub.authorId !== req.user.id) throw new PublicationRequestError("Akses ditolak", 403);
        const last = await tx.publicationVersion.findFirst({ where: { publicationId: pub.id }, orderBy: { number: "desc" } });
        return tx.publicationVersion.create({ data: {
          publicationId: pub.id, number: (last?.number || 0) + 1,
          versionDate,
          coverImage: files?.cover?.[0]?.path || null, coverRatio: ratio,
          pdfUrl: files?.pdf?.[0]?.path || null,
          changeSummary: req.body.changeSummary?.trim() || null,
        } });
      });
      res.set("Cache-Control", "private, no-store");
      return res.status(201).json({ success: true, data: await presentPublicationMedia(version, "authorized") });
    } catch (err: any) {
      if (err instanceof PublicationRequestError) return res.status(err.statusCode).json({ message: err.message, fields: err.fields });
      return res.status(500).json({ message: err.message });
    }
  });

router.put("/:id/versions/:versionId", authenticate, requirePublikasi,
  uploadPublication.fields([{ name: "cover", maxCount: 1 }, { name: "pdf", maxCount: 1 }]),
  async (req: any, res) => {
    try {
      const files = req.files as any;
      const uploadedRatio = await uploadedCoverRatio(files?.cover?.[0]);
      const publish = req.body.publish === "true" || req.body.publish === true;
      const published = await prisma.$transaction(async tx => {
        // Read and validate after locking: another editor may have published
        // this version or saved new metadata while this request was uploading.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id}))`;
        const pub = await tx.publication.findUnique({ where: { id: req.params.id } });
        const current = await tx.publicationVersion.findUnique({ where: { id: req.params.versionId } });
        if (!pub || !current || current.publicationId !== pub.id || pub.format !== "WORKING_PAPER") throw new PublicationRequestError("Versi tidak ditemukan", 404);
        if (req.user.role === "PUBLIKASI_WRITER" && (pub.authorId !== req.user.id || publish)) throw new PublicationRequestError("Akses ditolak", 403);
        if (current.isPublished) throw new PublicationRequestError("Versi terbit bersifat permanen", 409);
        if (req.body.changeSummary !== undefined && typeof req.body.changeSummary !== "string")
          throw new PublicationRequestError("Ringkasan perubahan tidak valid", 422, { changeSummary: "Isi dengan teks" });
        const next = {
          coverImage: files?.cover?.[0]?.path || current.coverImage,
          coverRatio: files?.cover?.[0] ? uploadedRatio : current.coverRatio,
          pdfUrl: files?.pdf?.[0]?.path || current.pdfUrl,
          versionDate: parseDate(req.body.versionDate, "versionDate", current.versionDate)!,
          changeSummary: req.body.changeSummary !== undefined ? req.body.changeSummary.trim() || null : current.changeSummary,
        };
        if (!publish) return tx.publicationVersion.update({ where: { id: current.id }, data: next });
        const mediaErrors: Record<string, string> = {};
        if (!next.coverImage || !coverRatioValid("WORKING_PAPER", next.coverRatio)) mediaErrors.cover = "Cover A4 wajib";
        if (!next.pdfUrl) mediaErrors.pdf = "PDF wajib";
        if (current.number > 1 && !String(next.changeSummary || "").trim()) mediaErrors.changeSummary = "Ringkasan perubahan wajib";
        if (Object.keys(mediaErrors).length) throw new PublicationRequestError("Lengkapi berkas dan metadata versi", 422, mediaErrors);

        const staged = pub.draftData && typeof pub.draftData === "object" && !Array.isArray(pub.draftData) ? pub.draftData as Record<string, any> : {};
        const metadata = workingPaperMetadata(staged, req.body);
        const publishedAt = parseDate(metadata.publishedAt, "publishedAt", pub.publishedAt || new Date());
        const proposed = { ...pub, ...metadata, hasCurrentVersion: true };
        const errors = publicationValidation("WORKING_PAPER", proposed);
        if (Object.keys(errors).length) throw new PublicationRequestError("Lengkapi metadata sebelum terbit", 422, errors);
        if (metadata.title !== undefined && metadata.title !== pub.title) metadata.slug = await makeSlug(metadata.title, pub.id, tx);

        await tx.publicationVersion.updateMany({ where: { publicationId: pub.id, isCurrent: true }, data: { isCurrent: false } });
        const version = await tx.publicationVersion.update({ where: { id: current.id }, data: { ...next, isPublished: true, isCurrent: true } });
        await tx.publication.update({ where: { id: pub.id }, data: {
          ...metadata, status: "PUBLISHED", draftData: Prisma.DbNull,
          publishedAt, coverImage: next.coverImage, coverRatio: next.coverRatio, pdfUrl: next.pdfUrl,
        } });
        return version;
      });
      res.set("Cache-Control", "private, no-store");
      return res.json({ success: true, data: await presentPublicationMedia(published, "authorized") });
    } catch (err: any) {
      if (err instanceof PublicationRequestError) return res.status(err.statusCode).json({ message: err.message, fields: err.fields });
      return res.status(500).json({ message: err.message });
    }
  });

// Delete only an unpublished Working Paper version, never its published history.
router.delete("/:id/versions/:versionId/draft", authenticate, requirePublikasi, async (req: any, res) => {
  try {
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id}))`;
      const pub = await tx.publication.findUnique({ where: { id: req.params.id } });
      const version = await tx.publicationVersion.findUnique({ where: { id: req.params.versionId } });
      if (!pub || pub.format !== "WORKING_PAPER" || !version || version.publicationId !== pub.id)
        throw new PublicationRequestError("Versi tidak ditemukan", 404);
      if (req.user.role === "PUBLIKASI_WRITER" && pub.authorId !== req.user.id)
        throw new PublicationRequestError("Kamu tidak punya akses untuk menghapus versi ini", 403);
      if (version.isPublished || version.isCurrent)
        throw new PublicationRequestError("Versi yang sudah terbit atau ditetapkan sebagai versi terkini tidak dapat dihapus", 409);
      await tx.publicationVersion.delete({ where: { id: version.id } });
    });
    return res.json({ success: true, message: "Draf versi dihapus" });
  } catch (err: any) {
    if (err instanceof PublicationRequestError) return res.status(err.statusCode).json({ message: err.message });
    return res.status(500).json({ message: "Draf versi tidak dapat dihapus" });
  }
});

// ── POST /api/publications/submit ── (staf internal, masuk antrian REVIEW)
router.post("/submit",
  authenticateStaff,
  uploadPublication.fields([
    { name: "cover", maxCount: 1 },
    { name: "pdf", maxCount: 1 },
  ]),
  body("title").notEmpty().withMessage("Judul wajib diisi"),
  body("type").isIn(["ARTICLE", "PAPER", "JOURNAL"]).withMessage("Tipe tidak valid"),
  validate,
  async (req: any, res) => {
    try {
      const files = req.files as any;
      const {
        title, type, excerpt, content, abstract, categoryId,
        articleSubtype, paperSubtype, authors, keywords, institutions,
        volume, issue, year, doi, issn,
      } = req.body;

      const chosenFormat = resolvedFormat(req.body);
      if (chosenFormat === "PERSPECTIVE" && excerpt && String(excerpt).trim().split(/\s+/).length > 250)
        return res.status(422).json({ message: "Ringkasan Perspective maksimal 250 kata", fields: { excerpt: "Ringkasan maksimal 250 kata" } });
      if (chosenFormat === "JOURNAL") return res.status(422).json({ message: "Manara Journal masih dalam persiapan" });
      const resolvedType = typeForFormat(chosenFormat);

      const slug = await makeSlug(title);

      const pub = await prisma.publication.create({
        data: {
          type: resolvedType,
          format: chosenFormat,
          ...formatData(req.body),
          topics: req.body.topics ? parsePublicationTopics(req.body.topics) : [],
          coverRatio: await uploadedCoverRatio(files?.cover?.[0]),
          publicationCode: await nextPublicationCode(resolvedType,
            chosenFormat === "PERSPECTIVE" ? "COMMENTARY" : articleSubtype,
            chosenFormat === "POLICY_BRIEF" ? "POLICY_BRIEF" : chosenFormat === "WORKING_PAPER" ? "WORKING_PAPER" : paperSubtype),
          slug,
          title,
          excerpt: excerpt || null,
          content: content || null,
          abstract: abstract || null,
          coverImage: files?.cover?.[0]?.path || null,
          pdfUrl: files?.pdf?.[0]?.path || null,
          status: "REVIEW", // dipaksa, apapun yang dikirim client diabaikan
          isFeatured: false,
          authorId: req.user.id,
          categoryId: categoryId || null,
          articleSubtype: articleSubtype || null,
          paperSubtype: paperSubtype || null,
          authors: authors ? JSON.parse(authors) : [],
          keywords: keywords ? JSON.parse(keywords) : [],
          institutions: institutions ? JSON.parse(institutions) : [],
          volume: volume ? parseInt(volume) : null,
          issue: issue ? parseInt(issue) : null,
          year: year ? parseInt(year) : null,
          doi: doi || null,
          issn: issn || null,
        },
      });

      res.set("Cache-Control", "private, no-store");
      res.status(201).json({ success: true, data: await presentPublicationMedia(pub, "authorized"), message: "Tulisan kamu terkirim ke tim editor untuk ditinjau." });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }
);

// ── GET /api/publications/code/:code ── (published short-link resolver)
router.get("/code/:code", async (req, res) => {
  const code = req.params.code.toUpperCase();
  if (!/^MNR-[A-Z]{2,5}-\d{4,}$/.test(code)) {
    return res.status(404).json({ message: "Publikasi tidak ditemukan" });
  }

  try {
    const publication = await prisma.publication.findFirst({
      where: { publicationCode: { equals: code, mode: "insensitive" }, status: "PUBLISHED" },
      select: { publicationCode: true, type: true, slug: true },
    });
    if (!publication) return res.status(404).json({ message: "Publikasi tidak ditemukan" });
    return res.json({ success: true, data: publication });
  } catch (err: any) {
    return res.status(500).json({ message: err.message });
  }
});

// ── GET /api/publications/:slug ──
router.get("/:slug", async (req, res) => {
  try {
    const pub = await prisma.publication.findFirst({
      where: { slug: req.params.slug, status: "PUBLISHED" },
      select: {
        ...publicPublicationSelect,
        versions: {
          where: { isPublished: true },
          orderBy: { number: "desc" },
          select: {
            id: true,
            publicationId: true,
            number: true,
            versionDate: true,
            coverImage: true,
            coverRatio: true,
            pdfUrl: true,
            changeSummary: true,
            isPublished: true,
            isCurrent: true,
            createdAt: true,
          },
        },
      },
    });

    if (!pub) return res.status(404).json({ message: "Publikasi tidak ditemukan" });

    // Increment view count
    await prisma.publication.update({
      where: { id: pub.id },
      data: { viewCount: { increment: 1 } },
    }).catch(() => {});

    res.json({ success: true, data: await presentPublicationMedia(pub, "public") });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/publications ── (Writer bisa create draft/review, Editor+ bebas)
router.post("/",
  authenticate, requirePublikasi,
  uploadPublication.fields([
    { name: "cover", maxCount: 1 },
    { name: "pdf", maxCount: 1 },
  ]),
  body("type").isIn(["ARTICLE", "PAPER", "JOURNAL"]).withMessage("Tipe tidak valid"),
  validate,
  async (req: any, res) => {
    try {
      const files = req.files as any;
      const isWriter = req.user.role === "PUBLIKASI_WRITER";
      const editorRoles = ["SUPERADMIN", "SEKJEN", "PUBLIKASI_ADMIN", "PUBLIKASI_EDITOR"];
      const isEditorPlus = editorRoles.includes(req.user.role);

      const {
        title, type, excerpt, content, abstract,
        status: requestedStatus, isFeatured, categoryId,
        articleSubtype, paperSubtype,
        authors, keywords, topics, institutions,
        volume, issue, year, doi, reviewers, citations, issn,
      } = req.body;

      const chosenFormat = resolvedFormat(req.body);
      if (chosenFormat === "PERSPECTIVE" && excerpt && String(excerpt).trim().split(/\s+/).length > 250)
        return res.status(422).json({ message: "Ringkasan Perspective maksimal 250 kata", fields: { excerpt: "Ringkasan maksimal 250 kata" } });
      if (chosenFormat === "JOURNAL") return res.status(422).json({ message: "Manara Journal masih dalam persiapan" });
      const resolvedType = typeForFormat(chosenFormat);
      const coverRatio = await uploadedCoverRatio(files?.cover?.[0]);
      const parsedTopics = topics ? parsePublicationTopics(topics) : [];
      const parsedAuthors = jsonArray(authors);
      const parsedKeywords = jsonArray(keywords);
      const specifics = formatData(req.body);
      const publicationDate = req.body.publishedAt ? new Date(req.body.publishedAt) : null;
      if (publicationDate && Number.isNaN(publicationDate.getTime()))
        return res.status(422).json({ message: "Tanggal terbit tidak valid", fields: { publishedAt: "Periksa tanggal terbit" } });

      // Writer cuma boleh DRAFT atau REVIEW — nggak bisa publish/arsip sendiri,
      // meski dia kirim status lain lewat request manual.
      let status = requestedStatus || "DRAFT";
      if (isWriter && !["DRAFT", "REVIEW"].includes(status)) status = "DRAFT";
      if (status === "PUBLISHED") {
        const errors = publicationValidation(chosenFormat, {
          ...req.body, ...specifics, topics: parsedTopics, authors: parsedAuthors,
          keywords: parsedKeywords, coverImage: files?.cover?.[0]?.path,
          pdfUrl: files?.pdf?.[0]?.path, coverRatio, hasCurrentVersion: false,
        });
        if (Object.keys(errors).length) return res.status(422).json({ message: "Lengkapi kolom publikasi sebelum terbit", fields: errors });
      }

      // isFeatured itu keputusan editorial, Writer nggak boleh set sendiri.
      const featured = isEditorPlus ? isFeatured === "true" : false;

      const safeTitle = String(title || "").trim() || "Tanpa judul";
      const slug = await makeSlug(safeTitle);

      const pub = await prisma.publication.create({
        data: {
          type: resolvedType,
          format: chosenFormat,
          ...specifics,
          coverRatio,
          publicationCode: await nextPublicationCode(resolvedType,
            chosenFormat === "PERSPECTIVE" ? "COMMENTARY" : articleSubtype,
            chosenFormat === "POLICY_BRIEF" ? "POLICY_BRIEF" : chosenFormat === "WORKING_PAPER" ? "WORKING_PAPER" : paperSubtype),
          slug,
          title: safeTitle,
          excerpt: excerpt || null,
          content: content || null,
          abstract: abstract || null,
          coverImage: files?.cover?.[0]?.path || null,
          pdfUrl: files?.pdf?.[0]?.path || null,
          status,
          isFeatured: featured,
          authorId: req.user.id,
          categoryId: categoryId || null,
          publishedAt: publicationDate || (status === "PUBLISHED" ? new Date() : null),
          articleSubtype: chosenFormat === "PERSPECTIVE" ? "COMMENTARY" : articleSubtype || null,
          paperSubtype: chosenFormat === "POLICY_BRIEF" ? "POLICY_BRIEF" : chosenFormat === "WORKING_PAPER" ? "WORKING_PAPER" : paperSubtype || null,
          authors: parsedAuthors,
          keywords: parsedKeywords,
          topics: parsedTopics,
          institutions: institutions ? JSON.parse(institutions) : [],
          downloadCount: 0,
          volume: volume ? parseInt(volume) : null,
          issue: issue ? parseInt(issue) : null,
          year: year ? parseInt(year) : null,
          doi: doi || null,
          reviewers: reviewers ? JSON.parse(reviewers) : [],
          citations: citations ? JSON.parse(citations) : [],
          issn: issn || null,
          versions: chosenFormat === "WORKING_PAPER" && files?.cover?.[0] && files?.pdf?.[0] ? { create: {
            number: 1, versionDate: req.body.versionDate ? new Date(req.body.versionDate) : new Date(),
            coverImage: files.cover[0].path, coverRatio, pdfUrl: files.pdf[0].path,
          } } : undefined,
        },
      });

      res.set("Cache-Control", "private, no-store");
      res.status(201).json({ success: true, data: await presentPublicationMedia(pub, "authorized") });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }
);

// ── PUT /api/publications/:id ── (Writer: hanya draft miliknya, Editor+: bebas)
router.put("/:id",
  authenticate, requirePublikasi,
  uploadPublication.fields([
    { name: "cover", maxCount: 1 },
    { name: "pdf", maxCount: 1 },
  ]),
  async (req: any, res) => {
    try {
      const files = req.files as any;
      const uploadedRatio = await uploadedCoverRatio(files?.cover?.[0]);
      const result = await prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id}))`;
        const existing = await tx.publication.findUnique({ where: { id: req.params.id } });
        if (!existing) throw new PublicationRequestError("Tidak ditemukan", 404);

        const isWriter = req.user.role === "PUBLIKASI_WRITER";
        const editorRoles = ["SUPERADMIN", "SEKJEN", "PUBLIKASI_ADMIN", "PUBLIKASI_EDITOR"];
        const isEditorPlus = editorRoles.includes(req.user.role);

        // Writer cuma boleh sentuh miliknya sendiri, dan cuma selama masih DRAFT.
        if (isWriter && (existing.authorId !== req.user.id || existing.status !== "DRAFT")) {
          throw new PublicationRequestError("Kamu tidak punya akses untuk mengubah publikasi ini", 403);
        }

        const {
          title, excerpt, content, abstract,
          status: requestedStatus, isFeatured, categoryId,
          articleSubtype, paperSubtype,
          authors, keywords, topics, institutions,
          volume, issue, year, doi, reviewers, citations, issn,
        } = req.body;
        const publicationDate = parseDate(req.body.publishedAt, "publishedAt", null);

        let data: any = {};

        if (typeof title === "string" && title.trim()) {
          data.title = title;
          data.slug = title !== existing.title ? await makeSlug(title, req.params.id, tx) : existing.slug;
        }
        if (publicationDate) data.publishedAt = publicationDate;
        else if (req.body.publishedAt === "" && (req.body.format || existing.format) === "WORKING_PAPER") {
          // Clearing the date in an editorial draft means automatic/default date,
          // without erasing the date on the already published record.
          data.publishedAt = existing.status === "PUBLISHED" && requestedStatus !== "DRAFT" ? existing.publishedAt : null;
        }
        if (excerpt !== undefined) data.excerpt = excerpt || null;
        if (req.body.format === "PERSPECTIVE" && req.body.excerpt && String(req.body.excerpt).trim().split(/\s+/).length > 250)
          throw new PublicationRequestError("Ringkasan Perspective maksimal 250 kata", 422, { excerpt: "Ringkasan maksimal 250 kata" });
        if (content !== undefined) data.content = content || null;
        if (abstract !== undefined) data.abstract = abstract || null;
        if (files?.cover?.[0]?.path) data.coverImage = files.cover[0].path;
        if (files?.cover?.[0]) data.coverRatio = uploadedRatio;
        if (files?.pdf?.[0]?.path) data.pdfUrl = files.pdf[0].path;

        if (req.body.format !== undefined) {
          const chosenFormat = resolvedFormat(req.body);
          data.format = chosenFormat;
          data.type = typeForFormat(chosenFormat);
          if (chosenFormat === "PERSPECTIVE") data.articleSubtype = "COMMENTARY";
          if (chosenFormat === "POLICY_BRIEF") data.paperSubtype = "POLICY_BRIEF";
          if (chosenFormat === "WORKING_PAPER") data.paperSubtype = "WORKING_PAPER";
        }
        Object.assign(data, formatData(req.body));

        if (requestedStatus !== undefined) {
          // Writer cuma boleh transisi ke DRAFT atau REVIEW.
          data.status = isWriter && !["DRAFT", "REVIEW"].includes(requestedStatus)
            ? existing.status
            : requestedStatus;
          if (data.status === "PUBLISHED" && !existing.publishedAt && !publicationDate) {
            data.publishedAt = new Date();
          }
        }

        // isFeatured cuma boleh diubah Editor ke atas.
        if (isFeatured !== undefined && isEditorPlus) data.isFeatured = isFeatured === "true";

        if (categoryId !== undefined) data.categoryId = categoryId || null;
        if (articleSubtype !== undefined) data.articleSubtype = articleSubtype || null;
        if (paperSubtype !== undefined) data.paperSubtype = paperSubtype || null;
        if (authors !== undefined) data.authors = JSON.parse(authors);
        if (keywords !== undefined) data.keywords = JSON.parse(keywords);
        if (topics !== undefined) data.topics = parsePublicationTopics(topics);
        if (institutions !== undefined) data.institutions = JSON.parse(institutions);
        if (volume !== undefined) data.volume = volume ? parseInt(volume) : null;
        if (issue !== undefined) data.issue = issue ? parseInt(issue) : null;
        if (year !== undefined) data.year = year ? parseInt(year) : null;
        if (doi !== undefined) data.doi = doi || null;
        if (reviewers !== undefined) data.reviewers = JSON.parse(reviewers);
        if (citations !== undefined) data.citations = JSON.parse(citations);
        if (issn !== undefined) data.issn = issn || null;

        if (existing.status === "PUBLISHED" && requestedStatus === "DRAFT") {
          const draftData = { ...(existing.draftData as Record<string, any> || {}), ...data };
          const saved = await tx.publication.update({ where: { id: existing.id }, data: { draftData } });
          return { ...saved, ...draftData, status: "DRAFT" };
        }
        if (requestedStatus === "PUBLISHED" && existing.draftData) {
          data = { ...(existing.draftData as Record<string, any>), ...data };
        }
        if (requestedStatus === "PUBLISHED") {
          const proposed = { ...existing, ...data, hasCurrentVersion: !!(await tx.publicationVersion.findFirst({ where: { publicationId: existing.id, isCurrent: true, isPublished: true } })) };
          const errors = publicationValidation(proposed.format, proposed);
          if (Object.keys(errors).length) throw new PublicationRequestError("Lengkapi kolom publikasi sebelum terbit", 422, errors);
          data.draftData = Prisma.DbNull;
        }

        return tx.publication.update({
          where: { id: req.params.id },
          data,
        });
      });
      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data: await presentPublicationMedia(result, "authorized") });
    } catch (err: any) {
      if (err instanceof PublicationRequestError) return res.status(err.statusCode).json({ message: err.message, fields: err.fields });
      res.status(500).json({ message: err.message });
    }
  }
);


// Each unpublished-state action checks the exact current status under the
// publication lock. A submission in review requires editorial authority.
function deleteUnpublishedPublication(expectedStatus: "DRAFT" | "REVIEW") {
  return async (req: any, res: Response) => {
    const label = expectedStatus === "DRAFT" ? "Draf publikasi" : "Naskah reviu";
    try {
      await prisma.$transaction(async tx => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id}))`;
        const pub = await tx.publication.findUnique({ where: { id: req.params.id } });
        if (!pub) throw new PublicationRequestError("Publikasi tidak ditemukan", 404);
        if (req.user.role === "PUBLIKASI_WRITER" && (expectedStatus !== "DRAFT" || pub.authorId !== req.user.id))
          throw new PublicationRequestError("Kamu tidak punya akses untuk menghapus publikasi ini", 403);
        if (pub.status !== expectedStatus)
          throw new PublicationRequestError(`Hanya publikasi berstatus ${expectedStatus} yang dapat dihapus melalui fitur ini. Muat ulang daftar untuk melihat status terbaru.`, 409);
        const publishedVersion = await tx.publicationVersion.findFirst({ where: { publicationId: pub.id, OR: [{ isPublished: true }, { isCurrent: true }] }, select: { id: true } });
        if (publishedVersion)
          throw new PublicationRequestError("Publikasi memiliki riwayat versi terbit atau terkini dan tidak dapat dihapus sebagai naskah belum terbit", 409);
        // The database cascades to the draft's tags and versions. Do not remove
        // media from Cloudinary: file URLs can be shared with other records.
        await tx.publication.delete({ where: { id: pub.id } });
      });
      return res.json({ success: true, message: `${label} dihapus` });
    } catch (err: any) {
      if (err instanceof PublicationRequestError) return res.status(err.statusCode).json({ message: err.message });
      return res.status(500).json({ message: `${label} tidak dapat dihapus` });
    }
  };
}
router.delete("/:id/draft", authenticate, requirePublikasi, deleteUnpublishedPublication("DRAFT"));
router.delete("/:id/review", authenticate, requireEditor, deleteUnpublishedPublication("REVIEW"));

// Discard pending editorial metadata without altering the live publication.
router.delete("/:id/draft-revision", authenticate, requireEditor, async (req, res) => {
  try {
    await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${req.params.id}))`;
      const pub = await tx.publication.findUnique({ where: { id: req.params.id } });
      if (!pub) throw new PublicationRequestError("Publikasi tidak ditemukan", 404);
      if (pub.status !== "PUBLISHED" || !pub.draftData)
        throw new PublicationRequestError("Tidak ada revisi draf pada publikasi terbit", 409);
      await tx.publication.update({ where: { id: pub.id }, data: { draftData: Prisma.DbNull } });
    });
    return res.json({ success: true, message: "Revisi draf dibuang; publikasi terbit tetap tersedia" });
  } catch (err: any) {
    if (err instanceof PublicationRequestError) return res.status(err.statusCode).json({ message: err.message });
    return res.status(500).json({ message: "Revisi draf tidak dapat dibuang" });
  }
});

// ── DELETE /api/publications/:id ── (admin)
router.delete("/:id", authenticate, requireEditor, async (req, res) => {
  try {
    await prisma.publication.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Publikasi dihapus" });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/publications/:slug/download ── (paper & journal)
router.get("/:slug/download", async (req, res) => {
  try {
    const pub = await prisma.publication.findUnique({
      where: { slug: req.params.slug },
      select: { id: true, pdfUrl: true, title: true, status: true, format: true,
        versions: { where: { isCurrent: true, isPublished: true }, select: { pdfUrl: true } } },
    });

    if (!pub || pub.status !== "PUBLISHED") {
      return res.status(404).json({ message: "Publikasi tidak ditemukan" });
    }

    const downloadUrl = pub.format === "WORKING_PAPER" ? pub.versions[0]?.pdfUrl || pub.pdfUrl : pub.pdfUrl;
    if (!downloadUrl) {
      return res.status(404).json({ message: "File PDF tidak tersedia" });
    }

    // Increment download count
    await prisma.publication.update({
      where: { id: pub.id },
      data: { downloadCount: { increment: 1 } },
    }).catch(() => {});

    // Return URL saja — biarkan frontend yang handle redirect
    res.json({
      success: true,
      url: publishedMediaUrl(downloadUrl),
      title: pub.title,
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

export default router;
