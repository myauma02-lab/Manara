import type { Request } from 'express';
import { open, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { cloudinary } from '../middleware/upload';
import { AppError } from '../middleware/errorHandler';
import { removeR2Upload, storeR2File, storageProvider } from './r2Storage';

type InfoMedia = { coverImage?: string; fileUrl?: string };

async function validatePdf(file: Express.Multer.File) {
  const handle = await open(file.path, 'r');
  try {
    const header = Buffer.alloc(1024);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (!header.subarray(0, bytesRead).includes(Buffer.from('%PDF-'))) {
      throw new AppError('Lampiran bukan file PDF yang valid', 400);
    }
  } finally {
    await handle.close();
  }
}

// Store the validated media and its database reference together. If persistence
// fails, remove only the assets uploaded by this request; existing URLs remain.
export async function withInfoMedia<T>(req: Request, persist: (media: InfoMedia) => Promise<T>): Promise<T> {
  const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
  const cover = files.cover?.[0];
  const pdf = files.file?.[0];
  const stagedFiles = Object.values(files).flat();
  const uploadedIds: string[] = [];
  const r2Uploads: string[] = [];
  const media: InfoMedia = {};
  try {
    if (cover && cover.size > 5 * 1024 * 1024) throw new AppError('Cover maksimal 5 MB', 413);
    if (pdf && pdf.size > 20 * 1024 * 1024) throw new AppError('Lampiran maksimal 20 MB', 413);
    if (pdf) await validatePdf(pdf);

    if (storageProvider() === 'r2') {
      if (cover) {
        const result = await storeR2File(cover.path, cover.mimetype, 'info/cover');
        r2Uploads.push(result.filename);
        media.coverImage = result.path;
      }
      if (pdf) {
        const result = await storeR2File(pdf.path, pdf.mimetype, 'info/pdf');
        r2Uploads.push(result.filename);
        media.fileUrl = result.path;
      }
      return await persist(media);
    }

    if (cover) {
      const result = await cloudinary.uploader.upload(cover.path, {
        folder: 'manara/info', public_id: randomUUID(), resource_type: 'image',
        allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
        transformation: [{ quality: 'auto', fetch_format: 'auto' }],
      });
      uploadedIds.push(result.public_id);
      media.coverImage = result.secure_url;
      if (!media.coverImage) throw new AppError('URL cover tidak tersedia', 502);
    }
    if (pdf) {
      // Use the same Cloudinary PDF delivery type as the current publication system.
      const result = await cloudinary.uploader.upload(pdf.path, {
        folder: 'manara/info/pdf', public_id: randomUUID(), resource_type: 'image',
        allowed_formats: ['pdf'], format: 'pdf',
      });
      uploadedIds.push(result.public_id);
      media.fileUrl = result.secure_url;
      if (!media.fileUrl) throw new AppError('URL lampiran tidak tersedia', 502);
    }
    return await persist(media);
  } catch (error) {
    await Promise.allSettled(uploadedIds.map(id => cloudinary.uploader.destroy(id, { resource_type: 'image' })));
    await Promise.allSettled(r2Uploads.map(removeR2Upload));
    throw error;
  } finally {
    await Promise.allSettled(stagedFiles.map(file => unlink(file.path)));
  }
}
