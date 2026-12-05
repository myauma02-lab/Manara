// src/routes/settings.ts
import { Router, type Request, type RequestHandler } from 'express';
import { prisma } from '../utils/prisma';
import { authenticate, requireAdmin, requireOps } from '../middleware/auth';
import { uploadImage } from "../middleware/upload";

const router = Router();

const HERO_KEYS = new Set([
  "hero_bg_homepage", "hero_bg_tentang", "hero_bg_publikasi", "hero_bg_pusat_informasi",
  "hero_bg_layanan", "hero_bg_insight", "hero_bg_manapeople", "hero_bg_proyek",
]);

// Only the exact service settings used by the public pages are delegated to Ops.
const SERVICE_KEYS = [
  "layanan_legal-opinion", "layanan_legal-drafting", "layanan_legal-review",
  "layanan_event", "layanan_consulting", "layanan_pendaftaran-hukum",
  "service_research", "service_policy-brief", "service_training",
  "service_consulting", "service_event", "service_media",
  "research_hero_title", "research_hero_desc", "policy_brief_hero_title",
  "training_hero_title", "consulting_hero_title", "event_hero_title",
];
const OPS_KEYS = new Set(["ops_vendors", ...SERVICE_KEYS]);
const PUBLIC_KEYS = new Set([
  "site_title", "site_name", "site_tagline", "site_email", "site_phone", "contact_email",
  "hero_headline", "hero_subheadline",
  "journal_title", "journal_description", "journal_status", "journal_visual",
  "social_instagram", "social_twitter", "social_youtube", "social_linkedin",
  "youtube_podcast_playlist", "instagram_username",
  ...HERO_KEYS, ...SERVICE_KEYS,
]);

function isSettingKey(key: unknown): key is string {
  return typeof key === "string" && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(key);
}

function isSettingValue(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function requireSettingAccess(getKeys: (req: Request) => unknown[]): RequestHandler {
  return (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const keys = getKeys(req);
    if (!keys.every(isSettingKey)) {
      return res.status(400).json({ message: "Key pengaturan tidak valid" });
    }
    const guard = keys.length > 0 && keys.every(key => OPS_KEYS.has(key)) ? requireOps : requireAdmin;
    return guard(req, res, next);
  };
}

// Public lists always use the allowlist. Other keys require a permitted account
// and explicit lookup so internal settings cannot be included in that list.
router.get("/", (req, res, next) => {
  const key = req.query.key;
  if (key === undefined) return next();
  if (!isSettingKey(key)) return res.status(400).json({ message: "Key pengaturan tidak valid" });
  if (PUBLIC_KEYS.has(key)) return next();
  res.set("Cache-Control", "private, no-store");
  return authenticate(req, res, () => requireSettingAccess(() => [key])(req, res, next));
}, async (req, res) => {
  try {
    const key = req.query.key;
    if (isSettingKey(key)) {
      const setting = await prisma.siteSetting.findUnique({ where: { key }, select: { value: true } });
      return res.json({ success: true, data: setting?.value || null });
    }
    const settings = await prisma.siteSetting.findMany({
      where: { key: { in: [...PUBLIC_KEYS] } },
      select: { key: true, value: true },
    });
    const map = Object.fromEntries(settings.map(s => [s.key, s.value]));
    res.json({ success: true, data: map });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

/// POST /api/settings — upsert satu key (JSON/text)
router.post("/", authenticate, requireSettingAccess(req => [req.body?.key]), async (req, res) => {
  try {
    const { key, value } = req.body;
    if (!isSettingValue(value)) return res.status(400).json({ message: "Nilai pengaturan tidak valid" });
    const setting = await prisma.siteSetting.upsert({
      where: { key },
      update: { value: String(value) },
      create: { key, value: String(value) },
    });
    res.json({ success: true, data: setting });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

// POST /api/settings/bulk — upsert banyak key
router.post("/bulk", authenticate, (req, res, next) => {
  const settings = req.body?.settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings) || !Object.values(settings).every(isSettingValue)) {
    return res.status(400).json({ message: "Format tidak valid" });
  }
  return requireSettingAccess(() => Object.keys(settings))(req, res, next);
}, async (req, res) => {
  try {
    const entries = Object.entries(req.body.settings);
    const results = await prisma.$transaction(
      entries.map(([key, value]) =>
        prisma.siteSetting.upsert({
          where: { key },
          update: { value: String(value) },
          create: { key, value: String(value) },
        })
      )
    );
    res.json({ success: true, data: results.length });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

router.post(
  "/upload-image",
  authenticate,
  requireAdmin,
  uploadImage("hero-backgrounds").single("image"),
  async (req: any, res) => {
    try {
      const { key } = req.body;
      if (!isSettingKey(key) || !HERO_KEYS.has(key)) {
        return res.status(400).json({ message: "Key ilustrasi hero tidak valid" });
      }
      if (!req.file) return res.status(400).json({ message: "File gambar wajib diupload" });

      const imageUrl = req.file.path || req.file.filename || (req.file as any).location;
      if (!imageUrl) return res.status(500).json({ message: "Gagal upload gambar" });

      const setting = await prisma.siteSetting.upsert({
        where: { key },
        update: { value: imageUrl },
        create: { key, value: imageUrl },
      });

      res.json({ success: true, data: { key, url: imageUrl } });
    } catch (err: any) {
      res.status(500).json({ message: err.message });
    }
  }
);

// DELETE /api/settings/:key — hapus setting
router.delete("/:key", authenticate, requireSettingAccess(req => [req.params.key]), async (req, res) => {
  try {
    await prisma.siteSetting.delete({ where: { key: req.params.key } });
    res.json({ success: true });
  } catch (err: any) {
    res.status(500).json({ message: err.message });
  }
});

router.put('/:key', authenticate, requireSettingAccess(req => [req.params.key]), async (req, res) => {
  try {
    const value = req.body?.value;
    if (!isSettingValue(value)) return res.status(400).json({ message: "Nilai pengaturan tidak valid" });
    const setting = await prisma.siteSetting.upsert({
      where: { key: req.params.key },
      update: { value: String(value) },
      create: { key: req.params.key, value: String(value) },
    });
    res.json({ success: true, data: setting });
  } catch { res.status(500).json({ message: 'Server error' }); }
});

// Admin stats dashboard
router.get('/admin/stats', authenticate, requireAdmin, async (_req, res) => {
  const [articles, founders, projects, subscribers, applications] = await Promise.all([
    prisma.article.count(),
    prisma.founder.count(),
    prisma.project.count(),
    prisma.newsletterSubscriber.count({ where: { status: 'ACTIVE' } }),
    prisma.application.count({ where: { status: 'PENDING' } }),
  ]);
  res.json({ success: true, data: { articles, founders, projects, subscribers, pendingApplications: applications } });
});

export default router;
