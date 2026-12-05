// src/routes/research.ts
import { Router } from 'express';
import slugify from 'slugify';
import { prisma } from '../utils/prisma';
import { authenticate, requireEditor } from '../middleware/auth';

const router = Router();

router.get('/', async (req, res) => {
  try {
    const { page = '1', limit = '10', category, year, search } = req.query as any;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const where: any = { status: 'PUBLISHED' };
    if (category) where.category = { slug: category };
    if (year) where.year = parseInt(year);
    if (search) where.OR = [
      { title: { contains: search, mode: 'insensitive' } },
      { abstract: { contains: search, mode: 'insensitive' } },
    ];
    const [papers, total] = await Promise.all([
      prisma.researchPaper.findMany({
        where, skip, take: parseInt(limit),
        orderBy: { publishedAt: 'desc' },
        include: { category: true, uploadedBy: { select: { id: true, name: true } } },
      }),
      prisma.researchPaper.count({ where }),
    ]);
    res.json({ success: true, data: papers, pagination: { page: parseInt(page), total, pages: Math.ceil(total / parseInt(limit)) } });
  } catch {
    res.status(500).json({ message: 'Gagal memuat paper' });
  }
});

// Authorized read access to the legacy archive, including unpublished records.
// New editorial work uses /api/publications instead of this model.
router.get('/admin/all', authenticate, requireEditor, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const page = Number(req.query.page ?? 1);
  const limit = Number(req.query.limit ?? 50);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger((page - 1) * limit)) {
    return res.status(400).json({ message: 'Pagination tidak valid' });
  }
  try {
    const [data, total] = await Promise.all([
      prisma.researchPaper.findMany({
        skip: (page - 1) * limit,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { category: true, uploadedBy: { select: { id: true, name: true } } },
      }),
      prisma.researchPaper.count(),
    ]);
    return res.json({ success: true, data, pagination: { page, total, pages: Math.ceil(total / limit) } });
  } catch {
    return res.status(500).json({ message: 'Gagal memuat arsip paper' });
  }
});

router.get('/admin/:id', authenticate, requireEditor, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const paper = await prisma.researchPaper.findUnique({
      where: { id: req.params.id },
      include: { category: true, uploadedBy: { select: { id: true, name: true } } },
    });
    if (!paper) return res.status(404).json({ message: 'Paper tidak ditemukan' });
    return res.json({ success: true, data: paper });
  } catch {
    return res.status(500).json({ message: 'Gagal memuat arsip paper' });
  }
});

router.get('/:slug', async (req, res) => {
  try {
    const paper = await prisma.researchPaper.findUnique({
      where: { slug: req.params.slug, status: 'PUBLISHED' },
      include: { category: true, uploadedBy: { select: { id: true, name: true } } },
    });
    if (!paper) return res.status(404).json({ message: 'Paper tidak ditemukan' });
    return res.json({ success: true, data: paper });
  } catch {
    return res.status(500).json({ message: 'Gagal memuat paper' });
  }
});

router.get('/:slug/download', async (req, res) => {
  try {
    const paper = await prisma.researchPaper.findUnique({
      where: { slug: req.params.slug, status: 'PUBLISHED' },
      select: { id: true, pdfUrl: true },
    });
    if (!paper?.pdfUrl) return res.status(404).json({ message: 'File tidak tersedia' });

    // Recheck publication status and the PDF reference in the counter update.
    // A concurrent unpublish or file replacement must not return the old URL.
    const result = await prisma.researchPaper.updateMany({
      where: { id: paper.id, status: 'PUBLISHED', pdfUrl: paper.pdfUrl },
      data: { downloadCount: { increment: 1 } },
    });
    if (result.count === 0) return res.status(404).json({ message: 'File tidak tersedia' });
    return res.json({ success: true, url: paper.pdfUrl });
  } catch {
    return res.status(500).json({ message: 'Gagal memuat file paper' });
  }
});

// New research papers belong to the unified Publication model. Do not parse
// legacy uploads or silently create a record that has no stored media or code.
router.post('/', authenticate, requireEditor, (_req, res) => {
  return res.status(410).json({
    success: false,
    message: 'Pembuatan Research Paper telah dipindahkan ke CMS Publikasi. Gunakan formulir Research Paper yang aktif.',
    replacement: {
      endpoint: '/api/publications',
      type: 'PAPER',
      format: 'RESEARCH_PAPER',
      cmsPath: '/dashboard/publikasi/new?format=RESEARCH_PAPER',
    },
  });
});

router.put('/:id', authenticate, requireEditor, async (req, res) => {
  try {
    const { title, abstract, authors, status, volume, issue, year, doi, keywords } = req.body;
    const data: any = { abstract, status, volume, issue, doi };
    if (title) { data.title = title; data.slug = slugify(title, { lower: true, strict: true }); }
    if (authors) data.authors = JSON.parse(authors);
    if (year) data.year = parseInt(year);
    if (keywords) data.keywords = JSON.parse(keywords);
    if (status === 'PUBLISHED') data.publishedAt = new Date();
    const paper = await prisma.researchPaper.update({ where: { id: req.params.id }, data });
    res.json({ success: true, data: paper });
  } catch { res.status(500).json({ message: 'Server error' }); }
});

router.delete('/:id', authenticate, requireEditor, async (req, res) => {
  await prisma.researchPaper.delete({ where: { id: req.params.id } });
  res.json({ success: true, message: 'Paper dihapus' });
});

export default router;
