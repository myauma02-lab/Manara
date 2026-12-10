// src/middleware/upload.ts
import multer from 'multer';
import { v2 as cloudinary } from 'cloudinary';
import { CloudinaryStorage } from 'multer-storage-cloudinary';
import { tmpdir } from 'node:os';
import type { RequestHandler } from 'express';
import { AppError } from './errorHandler';
import { r2MulterStorage, storageProvider, type MediaPrefix } from '../services/r2Storage';

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

export { cloudinary };

const createStorage = (folder: string) =>
  new CloudinaryStorage({
    cloudinary,
    params: async (_req, file) => ({
      folder: `manara/${folder}`,
      allowed_formats: ['jpg', 'jpeg', 'png', 'webp', 'gif'],
      transformation: [{ quality: 'auto', fetch_format: 'auto' }],
      public_id: `${Date.now()}-${file.originalname.replace(/\s+/g, "-")}`,
    }),
  });

const pdfStorage = new CloudinaryStorage({
  cloudinary,
  params: async (_req, file) => ({
    folder: 'manara/papers',
    allowed_formats: ['pdf'],
    resource_type: 'raw',
    public_id: `${Date.now()}-${file.originalname.replace(/\s+/g, "-")}`,
  }),
});

const cvStorage = new CloudinaryStorage({
  cloudinary,
  params: async (_req, file) => ({
    folder: 'manara/applications',
    allowed_formats: ['pdf', 'doc', 'docx'],
    resource_type: 'raw',
    public_id: `${Date.now()}-${file.originalname.replace(/\s+/g, "-")}`,
  }),
});

const fileFilter = (_req: any, file: Express.Multer.File, cb: multer.FileFilterCallback) => {
  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  if (allowed.includes(file.mimetype)) cb(null, true);
  else cb(new Error('Format file tidak didukung'));
};

export const uploadImage = (folder: MediaPrefix) =>
  multer({ storage: storageProvider() === 'r2' ? r2MulterStorage(folder) : createStorage(folder), fileFilter, limits: { fileSize: 5 * 1024 * 1024 } });

// Stage Info files on disk so a 20 MB PDF does not have to be buffered in RAM.
// The persistence helper validates both files before sending them to Cloudinary.
const infoMultipart = multer({
  dest: tmpdir(),
  limits: { fileSize: 20 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === 'cover' && ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype)) {
      return cb(null, true);
    }
    if (file.fieldname === 'file' && (file.mimetype === 'application/pdf' ||
      (file.mimetype === 'application/octet-stream' && /\.pdf$/i.test(file.originalname)))) {
      return cb(null, true);
    }
    return cb(new AppError(file.fieldname === 'cover' ? 'Cover harus berupa gambar JPG, PNG, WebP, atau GIF' : 'Lampiran harus berupa PDF', 400));
  },
}).fields([{ name: 'cover', maxCount: 1 }, { name: 'file', maxCount: 1 }]);

export const uploadInfo: RequestHandler = (req, res, next) => {
  infoMultipart(req, res, error => {
    if (error instanceof multer.MulterError) {
      return next(new AppError(error.code === 'LIMIT_FILE_SIZE' ? 'Ukuran file maksimal 20 MB' : 'Jumlah atau field upload tidak valid', error.code === 'LIMIT_FILE_SIZE' ? 413 : 400));
    }
    return next(error);
  });
};

export const uploadPDF = multer({
  storage: storageProvider() === 'r2' ? r2MulterStorage('finance/attachments') : pdfStorage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf') cb(null, true);
    else cb(new Error('Hanya file PDF yang diizinkan'));
  },
});

export const uploadCV = multer({
  storage: storageProvider() === 'r2' ? r2MulterStorage('applications') : cvStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['application/pdf', 'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error('Hanya PDF/DOC yang diizinkan'));
  },
});

// ─────────────────────────────────────────────
// Upload Publication (Cover + PDF)
// ─────────────────────────────────────────────

const publicationStorage = new CloudinaryStorage({
  cloudinary,
  params: async (_req, file) => {
    const isPdf = file.fieldname === "pdf";
    return {
      folder: isPdf ? "manara/publications/pdf" : "manara/publications/cover",
      // Keep the existing PDF delivery resource type.
      resource_type: "image",
      allowed_formats: isPdf ? ["pdf"] : ["jpg", "jpeg", "png", "webp", "gif"],
      format: isPdf ? "pdf" : undefined,
      transformation: isPdf ? undefined : [{ quality: "auto", fetch_format: "auto" }],
      public_id: `${Date.now()}-${file.originalname.replace(/\s+/g, "-")}`,
    };
  },
});

export const uploadPublication = multer({
  storage: storageProvider() === 'r2' ? r2MulterStorage(file => file.fieldname === 'pdf' ? 'publications/pdf' : 'publications/cover') : publicationStorage,
  limits: {
    fileSize: 20 * 1024 * 1024,
    files: 2,
  },
  fileFilter: (_req, file, cb) => {
    if (file.fieldname === "cover" && ["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.mimetype)) {
      return cb(null, true);
    }
    if (file.fieldname === "pdf" && file.mimetype === "application/pdf") return cb(null, true);
    return cb(new AppError(file.fieldname === "cover" ? "Cover harus berupa gambar JPG, PNG, WebP, atau GIF" : "Naskah PDF harus berupa file PDF", 400));
  },
});
