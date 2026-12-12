import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { prisma } from "../utils/prisma";

// Deliberately explicit: adding an Academy role to Prisma must never grant it
// legacy staff privileges or allow the existing user-management API to assign it.
export const STAFF_ROLES = ["SUPERADMIN", "SEKJEN", "PUBLIKASI_ADMIN", "PUBLIKASI_EDITOR", "PUBLIKASI_WRITER", "HR", "OPERASIONAL", "KEUANGAN"] as const;
export const STAFF_AUDIENCE = "manara-staff";
export function isStaffRole(role: unknown): role is typeof STAFF_ROLES[number] {
  return typeof role === "string" && (STAFF_ROLES as readonly string[]).includes(role);
}

export interface AuthRequest extends Request {
  staffExpiresAt?: Date;
  user?: {
    id: string;
    email: string;
    name: string;
    role: string;
  };
}

// ── Verifikasi JWT ──────────────────────────────────
export const authenticateStaff = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  res.set("Cache-Control", "private, no-store");
  try {
    // The existing staff client uses Bearer tokens, not cookies. In particular,
    // don't allow a future Academy session cookie to authenticate legacy routes.
    const token = req.headers.authorization?.match(/^Bearer ([^\s]+)$/i)?.[1];

    if (!token) {
      return res.status(401).json({ message: "Tidak terautentikasi" });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET!, { algorithms: ["HS256"] });
    // Compatibility for currently issued (unscoped) staff JWTs. New tokens carry
    // the staff audience; explicitly reject every other audience and role.
    if (typeof decoded !== "object" || typeof decoded.id !== "string" || !decoded.id ||
        !isStaffRole(decoded.role) || (decoded.aud !== undefined && decoded.aud !== STAFF_AUDIENCE) ||
        typeof decoded.exp !== "number") {
      return res.status(401).json({ message: "Sesi staf tidak valid" });
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });

    if (!user || !user.isActive) {
      return res.status(401).json({ message: "Akun tidak aktif atau tidak ditemukan" });
    }
    if (!isStaffRole(user.role)) return res.status(403).json({ message: "Akses staf diperlukan" });

    req.user = user;
    req.staffExpiresAt = new Date(decoded.exp * 1000);
    next();
  } catch {
    return res.status(401).json({ message: "Token tidak valid" });
  }
};

// All existing imports now use the fail-closed staff boundary. Academy must
// implement a separate session verifier and private route namespace in MA-01.
export const authenticate = authenticateStaff;

// ── Role Guards ─────────────────────────────────────

// Hanya superadmin
export const requireSuperAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.user?.role !== "SUPERADMIN") {
    return res.status(403).json({ message: "Akses ditolak: Super Admin only" });
  }
  next();
};

// Superadmin atau Sekjen
export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  const allowed = ["SUPERADMIN", "SEKJEN"];
  if (!allowed.includes(req.user?.role || "")) {
    return res.status(403).json({ message: "Akses ditolak" });
  }
  next();
};

// Tim Publikasi (semua level)
export const requirePublikasi = (req: AuthRequest, res: Response, next: NextFunction) => {
  const allowed = [
    "SUPERADMIN", "SEKJEN",
    "PUBLIKASI_ADMIN", "PUBLIKASI_EDITOR", "PUBLIKASI_WRITER",
  ];
  if (!allowed.includes(req.user?.role || "")) {
    return res.status(403).json({ message: "Akses ditolak: Tim Publikasi only" });
  }
  next();
};

// Editor ke atas (bisa approve)
export const requireEditor = (req: AuthRequest, res: Response, next: NextFunction) => {
  const allowed = [
    "SUPERADMIN", "SEKJEN",
    "PUBLIKASI_ADMIN", "PUBLIKASI_EDITOR",
  ];
  if (!allowed.includes(req.user?.role || "")) {
    return res.status(403).json({ message: "Akses ditolak: Editor only" });
  }
  next();
};

// Tim HR
export const requireHR = (req: AuthRequest, res: Response, next: NextFunction) => {
  const allowed = ["SUPERADMIN", "SEKJEN", "HR"];
  if (!allowed.includes(req.user?.role || "")) {
    return res.status(403).json({ message: "Akses ditolak: Tim HR only" });
  }
  next();
};

// Tim Operasional
export const requireOps = (req: AuthRequest, res: Response, next: NextFunction) => {
  const allowed = ["SUPERADMIN", "SEKJEN", "OPERASIONAL"];
  if (!allowed.includes(req.user?.role || "")) {
    return res.status(403).json({ message: "Akses ditolak: Tim Operasional only" });
  }
  next();
};

// Tim Keuangan
export const requireKeuangan = (req: AuthRequest, res: Response, next: NextFunction) => {
  const allowed = ["SUPERADMIN", "SEKJEN", "KEUANGAN"];
  if (!allowed.includes(req.user?.role || "")) {
    return res.status(403).json({ message: "Akses ditolak: Tim Keuangan only" });
  }
  next();
};

// Helper: cek apakah user adalah writer only
export const isWriterOnly = (role: string) => role === "PUBLIKASI_WRITER";
