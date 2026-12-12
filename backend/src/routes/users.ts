import { Router, type Response } from "express";
import { Prisma, UserRole } from "@prisma/client";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../utils/prisma";
import { authenticate, requireAdmin, requireSuperAdmin, STAFF_ROLES, isStaffRole, type AuthRequest } from "../middleware/auth";
import { AppError } from "../middleware/errorHandler";

const router = Router();
const ADMIN_ROLES: UserRole[] = [UserRole.SUPERADMIN, UserRole.SEKJEN];
const SUPERADMIN_ROLES: UserRole[] = [UserRole.SUPERADMIN];

const userSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
  avatar: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

const nameSchema = z.string().trim().min(1, "Nama wajib diisi");
const roleSchema = z.enum(STAFF_ROLES, { errorMap: () => ({ message: "Role staf tidak valid" }) });
const passwordSchema = z.string().min(8, "Password minimal 8 karakter");
const createSchema = z.object({
  name: nameSchema,
  email: z.string().trim().email("Email tidak valid"),
  password: passwordSchema,
  role: roleSchema,
});
const updateSchema = z.object({
  name: nameSchema.optional(),
  role: roleSchema.optional(),
  isActive: z.boolean().optional(),
}).refine(data => Object.values(data).some(value => value !== undefined), "Tidak ada perubahan akun yang valid");
const resetSchema = z.object({ newPassword: passwordSchema });

// Recheck the actor and protect account changes inside a serializable transaction.
// A concurrent demotion, deactivation, or removal of the last Superadmin must
// not allow two requests to bypass the same role and account-count checks.
async function manageUsers<T>(
  actorId: string,
  allowedRoles: UserRole[],
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async tx => {
    const actor = await tx.user.findUnique({ where: { id: actorId }, select: { role: true, isActive: true } });
    if (!actor?.isActive || !allowedRoles.includes(actor.role)) {
      throw new AppError("Akses pengelolaan pengguna ditolak", 403);
    }
    return operation(tx);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

async function protectLastSuperadmin(tx: Prisma.TransactionClient, target: { id: string; role: UserRole; isActive: boolean }) {
  if (target.role !== UserRole.SUPERADMIN || !target.isActive) return;
  const remaining = await tx.user.count({
    where: { role: UserRole.SUPERADMIN, isActive: true, id: { not: target.id } },
  });
  if (remaining === 0) throw new AppError("Minimal satu Superadmin aktif harus dipertahankan", 409);
}

function handleUserError(res: Response, error: unknown) {
  if (error instanceof AppError) return res.status(error.statusCode).json({ message: error.message });
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return res.status(400).json({ message: "Email sudah terdaftar" });
    if (error.code === "P2025") return res.status(404).json({ message: "Pengguna tidak ditemukan" });
    if (error.code === "P2003") return res.status(409).json({ message: "Akun masih memiliki data terkait. Nonaktifkan akun untuk mempertahankan data tersebut." });
    if (error.code === "P2034") return res.status(409).json({ message: "Ada perubahan akun bersamaan. Muat ulang daftar dan coba lagi." });
  }
  return res.status(500).json({ message: "Gagal mengelola pengguna" });
}

// This router is shared by /api/users and /api/auth/users.
router.get("/", authenticate, requireAdmin, async (_req, res) => {
  res.set("Cache-Control", "private, no-store");
  try {
    const users = await prisma.user.findMany({ where: { role: { in: [...STAFF_ROLES] } }, select: userSelect, orderBy: { createdAt: "asc" } });
    res.json({ success: true, data: users });
  } catch (error) {
    handleUserError(res, error);
  }
});

router.post("/", authenticate, requireAdmin, async (req: AuthRequest, res) => {
  res.set("Cache-Control", "private, no-store");
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0].message });
  const { name, email, password, role } = parsed.data;
  try {
    const hashed = await bcrypt.hash(password, 12);
    // The authorized leadership selects SUPERADMIN only for the Director or Sekjen.
    const user = await manageUsers(req.user!.id, ADMIN_ROLES, tx => tx.user.create({
      data: { name, email, role, password: hashed },
      select: userSelect,
    }));
    return res.status(201).json({ success: true, data: user });
  } catch (error) {
    return handleUserError(res, error);
  }
});

router.put("/:id", authenticate, requireAdmin, async (req: AuthRequest, res) => {
  res.set("Cache-Control", "private, no-store");
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0].message });
  const data = parsed.data;
  try {
    const user = await manageUsers(req.user!.id, ADMIN_ROLES, async tx => {
      const target = await tx.user.findUnique({ where: { id: req.params.id }, select: { id: true, role: true, isActive: true } });
      if (!target || !isStaffRole(target.role)) throw new AppError("Pengguna staf tidak ditemukan", 404);

      const nextRole = data.role ?? target.role;
      const nextActive = data.isActive ?? target.isActive;
      if (target.id === req.user!.id && (!nextActive || !ADMIN_ROLES.includes(nextRole))) {
        throw new AppError("Akun sendiri tidak dapat dinonaktifkan atau kehilangan akses admin", 400);
      }
      if (!nextActive || nextRole !== UserRole.SUPERADMIN) {
        await protectLastSuperadmin(tx, target);
      }
      return tx.user.update({ where: { id: target.id }, data, select: userSelect });
    });
    return res.json({ success: true, data: user });
  } catch (error) {
    return handleUserError(res, error);
  }
});

// Also used by the legacy /api/auth/reset-password/:userId endpoint.
export async function resetUserPassword(req: AuthRequest, res: Response) {
  const parsed = resetSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0].message });
  const id = req.params.id ?? req.params.userId;
  try {
    const hashed = await bcrypt.hash(parsed.data.newPassword, 12);
    await manageUsers(req.user!.id, SUPERADMIN_ROLES, async tx => {
      const target = await tx.user.findUnique({ where: { id }, select: { role: true } });
      if (!target || !isStaffRole(target.role)) throw new AppError("Pengguna staf tidak ditemukan", 404);
      return tx.user.update({ where: { id }, data: { password: hashed }, select: { id: true } });
    });
    return res.json({ success: true, message: "Password berhasil direset" });
  } catch (error) {
    return handleUserError(res, error);
  }
}

router.post("/:id/reset-password", authenticate, requireSuperAdmin, resetUserPassword);

router.delete("/:id", authenticate, requireSuperAdmin, async (req: AuthRequest, res) => {
  try {
    if (req.params.id === req.user!.id) throw new AppError("Tidak bisa menghapus akun sendiri", 400);
    await manageUsers(req.user!.id, SUPERADMIN_ROLES, async tx => {
      const target = await tx.user.findUnique({ where: { id: req.params.id }, select: { id: true, role: true, isActive: true } });
      if (!target || !isStaffRole(target.role)) throw new AppError("Pengguna staf tidak ditemukan", 404);
      await protectLastSuperadmin(tx, target);
      return tx.user.delete({ where: { id: target.id }, select: { id: true } });
    });
    return res.json({ success: true });
  } catch (error) {
    return handleUserError(res, error);
  }
});

export default router;
