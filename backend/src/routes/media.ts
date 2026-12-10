// src/routes/media.ts
import { Router } from 'express';
import { prisma } from '../utils/prisma';
import { authenticate, requireEditor } from '../middleware/auth';
import { uploadImage, cloudinary } from '../middleware/upload';
import { authorizedMediaUrl, privateMediaReference, removeR2Upload, PUBLISHED_PREFIXES } from '../services/r2Storage';

const router = Router();

// Publication and information uploads stay private until their database status
// allows public delivery. No arbitrary bucket key or CV/finance file is served.
router.get('/published/*', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  const key = (req.params as Record<string, string>)["0"] || "";
  const prefix = PUBLISHED_PREFIXES.find(value => key.startsWith(value + '/'));
  const reference = privateMediaReference(key);
  if (!prefix || !reference) return res.status(404).json({ message: 'Media tidak ditemukan' });
  try {
    let visible = false;
    if (prefix.startsWith('publications/')) {
      const field = prefix.endsWith('/cover') ? 'coverImage' : 'pdfUrl';
      const [publication, version] = await Promise.all([
        prisma.publication.findFirst({ where: { status: 'PUBLISHED', [field]: reference }, select: { id: true } }),
        prisma.publicationVersion.findFirst({ where: { isPublished: true, publication: { status: 'PUBLISHED' }, [field]: reference }, select: { id: true } }),
      ]);
      visible = !!(publication || version);
    } else {
      const field = prefix.endsWith('/cover') ? 'coverImage' : 'fileUrl';
      visible = !!await prisma.infoItem.findFirst({ where: { status: 'PUBLISHED', [field]: reference }, select: { id: true } });
    }
    if (!visible) return res.status(404).json({ message: 'Media tidak ditemukan' });
    const url = await authorizedMediaUrl(reference, [prefix]);
    return res.redirect(302, url!);
  } catch {
    return res.status(502).json({ message: 'Media sementara tidak tersedia' });
  }
});

router.get('/', authenticate, requireEditor, async (req, res) => {
  const { folder } = req.query as any;
  const where: any = {};
  if (folder) where.folder = folder;
  const files = await prisma.mediaFile.findMany({ where, orderBy: { createdAt: 'desc' } });
  res.json({ success: true, data: files });
});

router.post('/upload', authenticate, requireEditor,
  uploadImage('library').single('file'),
  async (req, res) => {
    try {
      const file = req.file as any;
      const media = await prisma.mediaFile.create({
        data: {
          filename: file.originalname,
          url: file.path,
          publicId: file.filename,
          mimeType: file.mimetype,
          size: file.size,
          folder: req.body.folder || 'library',
          alt: req.body.alt || null,
        }
      });
      res.status(201).json({ success: true, data: media });
    } catch (err: any) { res.status(500).json({ message: err.message }); }
  }
);

router.delete('/:id', authenticate, requireEditor, async (req, res) => {
  try {
    const file = await prisma.mediaFile.findUnique({ where: { id: req.params.id } });
    if (!file) return res.status(404).json({ message: 'File tidak ditemukan' });
    if (file.publicId.startsWith('r2:public:')) {
      // Only media-library objects belong to this delete endpoint.
      if (!file.publicId.startsWith('r2:public:library/')) return res.status(400).json({ message: 'ID media tidak valid' });
      await removeR2Upload(file.publicId);
    } else await cloudinary.uploader.destroy(file.publicId);
    await prisma.mediaFile.delete({ where: { id: req.params.id } });
    res.json({ success: true, message: 'File dihapus' });
  } catch { res.status(500).json({ message: 'Server error' }); }
});

export default router;
