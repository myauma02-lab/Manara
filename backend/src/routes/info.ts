import { Router } from "express";
import { InfoStatus, InfoType } from "@prisma/client";
import { prisma } from "../utils/prisma";
import { authenticate, requireEditor } from "../middleware/auth";
import { uploadInfo } from "../middleware/upload";
import { AppError } from "../middleware/errorHandler";
import { withInfoMedia } from "../services/infoMedia";
import { presentInfoMedia } from "../services/mediaPresentation";
import slugify from "slugify";

const router = Router();

async function makeSlug(title: string, excludeId?: string): Promise<string> {
  let base = slugify(title, { lower: true, strict: true }).substring(0, 80);
  let slug = base;
  let counter = 1;
  while (true) {
    const existing = await (prisma as any).infoItem.findUnique({ where: { slug } });
    if (!existing || existing.id === excludeId) break;
    slug = `${base}-${counter++}`;
  }
  return slug;
}

// ── GET /api/info — publik ───────────────────────────
router.get("/", async (req, res) => {
  try {
    const {
      type, search, featured,
      limit = "12", page = "1",
    } = req.query as any;

    const where: any = { status: "PUBLISHED" };
    if (type) where.type = type;
    if (featured === "true") where.isFeatured = true;
    if (search) {
      where.OR = [
        { title: { contains: search, mode: "insensitive" } },
        { excerpt: { contains: search, mode: "insensitive" } },
        { tags: { has: search } },
      ];
    }

    const take = Math.min(parseInt(limit), 50);
    const skip = (parseInt(page) - 1) * take;

    const [data, total] = await Promise.all([
      (prisma as any).infoItem.findMany({
        where,
        take,
        skip,
        orderBy: [
          { isFeatured: "desc" },
          { publishedAt: "desc" },
          { createdAt: "desc" },
        ],
      }),
      (prisma as any).infoItem.count({ where }),
    ]);

    res.json({
      success: true,
      data: await Promise.all(data.map((row: unknown) => presentInfoMedia(row, "public"))),
      pagination: { total, page: parseInt(page), pages: Math.ceil(total / take) },
    });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/info/counts — jumlah per type ───────────
router.get("/counts", async (_req, res) => {
  try {
    const counts = await (prisma as any).infoItem.groupBy({
      by: ["type"],
      where: { status: "PUBLISHED" },
      _count: true,
    });
    const result: Record<string, number> = {};
    counts.forEach((c: any) => { result[c.type] = c._count; });
    res.json({ success: true, data: result });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

// ── GET /api/info/admin/all — admin ─────────────────
router.get("/admin/all", authenticate, requireEditor, async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const { type, status, search, limit = "50", page = "1" } = req.query as any;
    const where: any = {};
    if (type) where.type = type;
    if (status) where.status = status;
    if (search) where.OR = [{ title: { contains: search, mode: "insensitive" } }];

    const take = Math.min(parseInt(limit), 100);
    const skip = (parseInt(page) - 1) * take;

    const [data, total] = await Promise.all([
      (prisma as any).infoItem.findMany({ where, take, skip, orderBy: { updatedAt: "desc" } }),
      (prisma as any).infoItem.count({ where }),
    ]);

    res.json({ success: true, data: await Promise.all(data.map((row: unknown) => presentInfoMedia(row, "authorized"))), pagination: { total, pages: Math.ceil(total / take) } });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

router.get("/admin/:id", authenticate, requireEditor, async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const item = await prisma.infoItem.findUnique({ where: { id: req.params.id } });
    if (!item) return res.status(404).json({ message: "Tidak ditemukan" });
    return res.json({ success: true, data: await presentInfoMedia(item, "authorized") });
  } catch {
    return res.status(500).json({ message: "Gagal memuat konten" });
  }
});

// ── GET /api/info/:slug ──────────────────────────────
router.get("/:slug", async (req, res) => {
  try {
    const item = await (prisma as any).infoItem.findFirst({
      where: { status: "PUBLISHED", OR: [{ slug: req.params.slug }, { id: req.params.slug }] },
    });
    if (!item) return res.status(404).json({ message: "Tidak ditemukan" });

    await (prisma as any).infoItem.update({
      where: { id: item.id },
      data: { viewCount: { increment: 1 } },
    }).catch(() => {});

    res.json({ success: true, data: await presentInfoMedia(item, "public") });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

// ── POST /api/info — admin ───────────────────────────
router.post("/",
  authenticate, requireEditor,
  uploadInfo,
  async (req: any, res) => {
    try {
      const item = await withInfoMedia(req, async media => {
        const {
          type, title, excerpt, content, status,
          isFeatured, isHighlight, tags,
          source, externalUrl,
          awardGiver, awardYear, awardCategory,
          issueNumber, issueYear,
          eventDate, eventEndDate, eventLocation, eventType,
        } = req.body;

        if (typeof title !== "string" || !title.trim() || !Object.values(InfoType).includes(type)) {
          throw new AppError("Judul dan tipe wajib diisi dengan benar", 400);
        }
        if (status !== undefined && !Object.values(InfoStatus).includes(status)) {
          throw new AppError("Status konten tidak valid", 400);
        }

        const slug = await makeSlug(title);
        return prisma.infoItem.create({
          data: {
            type,
            slug,
            title,
            excerpt: excerpt || null,
            content: content || null,
            status: status || "DRAFT",
            isFeatured: isFeatured === "true",
            isHighlight: isHighlight === "true",
            publishedAt: status === "PUBLISHED" ? new Date() : null,
            coverImage: media.coverImage || null,
            fileUrl: media.fileUrl || null,
            tags: tags ? JSON.parse(tags) : [],
            // NEWS
            source: source || null,
            externalUrl: externalUrl || null,
            // AWARD
            awardGiver: awardGiver || null,
            awardYear: awardYear ? parseInt(awardYear) : null,
            awardCategory: awardCategory || null,
            // MAGAZINE
            issueNumber: issueNumber || null,
            issueYear: issueYear ? parseInt(issueYear) : null,
            // AGENDA
            eventDate: eventDate ? new Date(eventDate) : null,
            eventEndDate: eventEndDate ? new Date(eventEndDate) : null,
            eventLocation: eventLocation || null,
            eventType: eventType || null,
          },
        });
      });

      res.set("Cache-Control", "private, no-store");
      res.status(201).json({ success: true, data: await presentInfoMedia(item, "authorized") });
    } catch (err) {
      res.status(err instanceof AppError ? err.statusCode : 500).json({ message: err instanceof AppError ? err.message : "Gagal menyimpan konten atau media" });
    }
  }
);

// ── PUT /api/info/:id — admin ────────────────────────
router.put("/:id",
  authenticate, requireEditor,
  uploadInfo,
  async (req: any, res) => {
    try {
      const updated = await withInfoMedia(req, async media => {
        const existing = await prisma.infoItem.findUnique({ where: { id: req.params.id } });
        if (!existing) throw new AppError("Tidak ditemukan", 404);

        // Only editor-controlled metadata is accepted. File URLs are set by the
        // upload service, or explicitly removed, and otherwise remain unchanged.
        const data: any = {};
        const textFields = ["excerpt", "content", "source", "externalUrl", "awardGiver", "awardCategory", "issueNumber", "eventLocation", "eventType"];
        for (const field of textFields) {
          if (req.body[field] !== undefined) data[field] = req.body[field] || null;
        }
        if (req.body.title !== undefined) {
          if (typeof req.body.title !== "string" || !req.body.title.trim()) throw new AppError("Judul wajib diisi", 400);
          data.title = req.body.title.trim();
        }
        if (req.body.status !== undefined) {
          if (!Object.values(InfoStatus).includes(req.body.status)) throw new AppError("Status konten tidak valid", 400);
          data.status = req.body.status;
        }

        if (data.title && data.title !== existing.title) {
          data.slug = await makeSlug(data.title, req.params.id);
        }
        if (req.body.removeCover === "true") data.coverImage = null;
        if (req.body.removeFile === "true") data.fileUrl = null;
        Object.assign(data, media);
        for (const field of ["isFeatured", "isHighlight"]) {
          if (req.body[field] !== undefined) data[field] = req.body[field] === "true" || req.body[field] === true;
        }
        if (req.body.tags !== undefined) data.tags = typeof req.body.tags === "string" ? JSON.parse(req.body.tags) : req.body.tags;
        for (const field of ["awardYear", "issueYear"]) {
          if (req.body[field] !== undefined) data[field] = req.body[field] ? parseInt(req.body[field]) : null;
        }
        for (const field of ["eventDate", "eventEndDate", "publishedAt"]) {
          if (req.body[field] !== undefined) data[field] = req.body[field] ? new Date(req.body[field]) : null;
        }
        if (data.status === "PUBLISHED" && !existing.publishedAt) {
          data.publishedAt = new Date();
        }

        return prisma.infoItem.update({
          where: { id: req.params.id },
          data,
        });
      });

      res.set("Cache-Control", "private, no-store");
      res.json({ success: true, data: await presentInfoMedia(updated, "authorized") });
    } catch (err) {
      res.status(err instanceof AppError ? err.statusCode : 500).json({ message: err instanceof AppError ? err.message : "Gagal menyimpan konten atau media" });
    }
  }
);

// ── DELETE /api/info/:id — admin ─────────────────────
router.delete("/:id", authenticate, requireEditor, async (req, res) => {
  try {
    await (prisma as any).infoItem.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: "Item dihapus" });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

export default router;
