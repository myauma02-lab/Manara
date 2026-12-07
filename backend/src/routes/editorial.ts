import { Router } from "express";
import { Prisma, type PublicationFormat } from "@prisma/client";
import { z } from "zod";
import { authenticate, isWriterOnly, requirePublikasi, type AuthRequest } from "../middleware/auth";
import { prisma } from "../utils/prisma";

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
}, authenticate, requirePublikasi);

// The settings service already stores private operational records. Colons keep
// these keys outside the generic settings API's permitted key alphabet.
const prefix = "editorial:v1:";
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const label = z.string().trim().min(1).max(400);
const day = z.string().date();
const review = z.object({
  id, reviewer: label, note: z.string().trim().min(1).max(5000),
  decision: z.enum(["Menunggu keputusan", "Perlu revisi", "Disetujui"]),
  response: z.string().max(5000), date: day,
});
const manuscript = z.object({
  id, lead: id, dept: z.string().max(400), due: day.or(z.literal("")),
  stage: z.number().int().min(0).max(9), quality: z.array(z.boolean()).length(6),
  reviews: z.array(review).max(150), sources: z.array(id).max(300),
  team: z.array(z.object({ member: id, role: label })).max(100),
});
const source = z.object({
  id, title: label, author: label, year: z.string().regex(/^\d{4}$/), type: label, dept: label,
  status: z.enum(["Perlu verifikasi", "Terverifikasi"]),
  url: z.string().max(2048).url().regex(/^https?:\/\//i).or(z.literal("")), locator: z.string().max(1000),
});
const member = z.object({ id, name: label, dept: label, capacity: z.number().int().min(1).max(100), color: z.string().regex(/^#[0-9a-f]{6}$/i) });
const target = z.object({ id: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), amount: z.number().int().min(1).max(999) });
const common = { base: z.number().int().min(0).max(99999998), summary: label };
const change = z.discriminatedUnion("kind", [
  z.object({ ...common, kind: z.literal("manuscript"), payload: manuscript }),
  z.object({ ...common, kind: z.literal("source"), payload: source }),
  z.object({ ...common, kind: z.literal("member"), payload: member }),
  z.object({ ...common, kind: z.literal("target"), payload: target }),
]);

const formats: PublicationFormat[] = ["RESEARCH_PAPER", "POLICY_BRIEF", "WORKING_PAPER", "PERSPECTIVE", "EDITORIAL_NOTE", "JOURNAL"];
const publicationFields = {
  id: true, title: true, authorId: true, department: true, format: true, status: true,
  createdAt: true, updatedAt: true, publishedAt: true, author: { select: { id: true, name: true } },
} satisfies Prisma.PublicationSelect;
type Publication = Prisma.PublicationGetPayload<{ select: typeof publicationFields }>;

function cmsManuscript(pub: Publication) {
  return {
    id: pub.id, title: pub.title, format: formats.indexOf(pub.format), dept: pub.department || "",
    lead: pub.authorId, team: [], stage: pub.status === "PUBLISHED" ? 9 : pub.status === "REVIEW" ? 5 : 0,
    published: pub.status === "PUBLISHED", publishedOn: pub.publishedAt?.toISOString() || "",
    due: "", body: "", quality: Array<boolean>(6).fill(false), sources: [], reviews: [],
    updated: pub.updatedAt.toISOString().slice(0, 10),
  };
}

router.get("/", async (req: AuthRequest, res, next) => {
  try {
    const user = req.user!;
    const writer = isWriterOnly(user.role);
    const pubs = await prisma.publication.findMany({
      where: { status: { not: "ARCHIVED" }, ...(writer && { authorId: user.id }) },
      select: publicationFields, orderBy: { updatedAt: "desc" },
    });
    const keys = ["member", "source", "target"].map(kind => ({ key: { startsWith: prefix + kind + ":" } }));
    const manuscripts = writer
      ? pubs.map(pub => ({ key: { startsWith: prefix + "manuscript:" + pub.id + ":" } }))
      : [{ key: { startsWith: prefix + "manuscript:" } }];
    const [rows, users] = await Promise.all([
      prisma.siteSetting.findMany({ where: { OR: [...keys, ...manuscripts] }, select: { value: true } }),
      prisma.user.findMany({ where: { isActive: true, role: { in: ["SUPERADMIN", "SEKJEN", "PUBLIKASI_ADMIN", "PUBLIKASI_EDITOR", "PUBLIKASI_WRITER"] } },
        select: { id: true, name: true }, orderBy: { name: "asc" } }),
    ]);
    const visible = new Set(pubs.map(pub => pub.id));
    const entries = rows.map(row => JSON.parse(row.value)).filter(entry => entry.kind !== "manuscript" || visible.has(entry.entity));
    const people = new Map([...users, ...pubs.map(p => p.author)].map(person => [person.id, person]));
    res.json({
      publications: pubs.map(cmsManuscript), entries,
      members: [...people.values()].map(p => ({ ...p, dept: "", capacity: null, color: "#557c88" })),
      actor: user.name, writer,
    });
  } catch (err) { next(err); }
});

router.post("/", async (req: AuthRequest, res, next) => {
  const parsed = change.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: "Periksa kembali kolom progres editorial." });
  const data = parsed.data;
  const user = req.user!;
  const writer = isWriterOnly(user.role);
  if (writer && data.kind !== "manuscript")
    return res.status(403).json({ message: "Pengaturan bersama dikelola editor." });
  const entityKey = prefix + data.kind + ":" + data.payload.id + ":";
  try {
    const outcome = await prisma.$transaction(async tx => {
      const last = await tx.siteSetting.findFirst({
        where: { key: { startsWith: entityKey } }, orderBy: { key: "desc" }, select: { value: true },
      });
      const previous = last ? JSON.parse(last.value) : null;
      let snapshot: object = data.payload;
      if (data.kind === "manuscript") {
        const pub = await tx.publication.findFirst({
          where: { id: data.payload.id, status: { not: "ARCHIVED" }, ...(writer && { authorId: user.id }) }, select: publicationFields,
        });
        if (!pub) return { status: 404, message: "Naskah tidak ditemukan." };
        const cms = cmsManuscript(pub);
        const prior = previous?.payload || cms;
        if (writer && (JSON.stringify(data.payload.quality) !== JSON.stringify(prior.quality) ||
          JSON.stringify(data.payload.reviews) !== JSON.stringify(prior.reviews)))
          return { status: 403, message: "Pemeriksaan dan keputusan review dikelola editor." };
        snapshot = { ...cms, ...data.payload, stage: cms.published ? 9 : data.payload.stage };
      }
      if ((previous?.version || 0) !== data.base) return { status: 409, message: "Progres sudah diperbarui. Salin perubahan Anda dan buka kembali data terbaru." };
      const version = data.base + 1;
      const entry = { kind: data.kind, entity: data.payload.id, version, payload: snapshot,
        summary: data.summary, actor: user.name, saved: new Date().toISOString() };
      // Concurrent writers of the same base must compete for the same unique key.
      await tx.siteSetting.create({ data: { key: entityKey + String(version).padStart(8, "0"), value: JSON.stringify(entry) } });
      return { status: 201, entry };
    });
    return res.status(outcome.status).json(outcome);
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002")
      return res.status(409).json({ message: "Progres sudah diperbarui. Buka kembali data terbaru." });
    next(err);
  }
});

export default router;
