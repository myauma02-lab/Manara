// src/routes/auth.ts

import { Router } from "express";
import { body } from "express-validator";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

import { prisma } from "../utils/prisma";
import { validate } from "../middleware/validate";
import { authenticate, AuthRequest, requireSuperAdmin, isStaffRole, STAFF_AUDIENCE } from "../middleware/auth";
import userRoutes, { resetUserPassword } from "./users";

const router = Router();

// ── POST /api/auth/login ──────────────────────────────
router.post(
  "/login",
  body("email").isEmail(),
  body("password").notEmpty(),
  validate,
  async (req, res) => {
    try {
      const { email, password } = req.body;

      const user = await prisma.user.findUnique({ where: { email } });
      if (!user || !user.isActive || !isStaffRole(user.role) || !user.password) {
        return res.status(401).json({ message: "Email atau password salah" });
      }

      const valid = await bcrypt.compare(password, user.password);
      if (!valid) {
        return res.status(401).json({ message: "Email atau password salah" });
      }

      await prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });

      if (!process.env.JWT_SECRET) {
        throw new Error("JWT_SECRET is not configured");
      }

      const token = jwt.sign(
        { id: user.id, role: user.role },
        process.env.JWT_SECRET,
        { expiresIn: "7d", algorithm: "HS256", audience: STAFF_AUDIENCE }
      );

      res.set("Cache-Control", "private, no-store").json({
        success: true,
        token,
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role,
          avatar: user.avatar,
        },
      });
    } catch {
      res.status(500).json({ message: "Server error" });
    }
  }
);

// Reuse the same account-management policy as /api/users.
router.use("/users", userRoutes);

/* ============================================================
   GET CURRENT USER
============================================================ */

router.get("/me", authenticate, async (req: AuthRequest, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: {
        id: req.user!.id,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        avatar: true,
        createdAt: true,
      },
    });

    return res.json({ success: true, user, data: user });
  } catch {
    return res.status(500).json({
      message: "Server error",
    });
  }
});

/* ============================================================
   UPDATE PROFILE
============================================================ */

router.put("/profile", authenticate, async (req: AuthRequest, res) => {
  try {
    const { name } = req.body;

    const user = await prisma.user.update({
      where: {
        id: req.user!.id,
      },
      data: {
        name,
      },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        avatar: true,
      },
    });

    return res.json({
      success: true,
      user,
    });
  } catch {
    return res.status(500).json({
      message: "Server error",
    });
  }
});

/* ============================================================
   CHANGE PASSWORD
============================================================ */
router.post("/change-password",
  authenticate,
  body("currentPassword").notEmpty().withMessage("Password lama wajib diisi"),
  body("newPassword").isLength({ min: 8 }).withMessage("Password baru minimal 8 karakter"),
  body("confirmPassword").notEmpty().withMessage("Konfirmasi password wajib diisi"),
  validate,
  async (req: any, res: any) => {
    try {
      const { currentPassword, newPassword, confirmPassword } = req.body;
      const userId = req.user.id;

      if (newPassword !== confirmPassword) {
        return res.status(400).json({ message: "Password baru dan konfirmasi tidak cocok" });
      }

      // Ambil user dengan password
      const user = await prisma.user.findUnique({ where: { id: userId } });
      if (!user || !isStaffRole(user.role) || !user.password || !user.isActive) return res.status(404).json({ message: "User staf tidak ditemukan" });

      // Verifikasi password lama
      const isValid = await bcrypt.compare(currentPassword, user.password);
      if (!isValid) {
        return res.status(400).json({ message: "Password lama tidak benar" });
      }

      // Pastikan password baru berbeda
      const isSame = await bcrypt.compare(newPassword, user.password);
      if (isSame) {
        return res.status(400).json({ message: "Password baru tidak boleh sama dengan password lama" });
      }

      // Hash & simpan password baru
      const hashed = await bcrypt.hash(newPassword, 12);
      await prisma.user.update({
        where: { id: userId },
        data: { password: hashed },
      });

      res.json({ success: true, message: "Password berhasil diubah" });
    } catch {
      res.status(500).json({ message: "Server error" });
    }
  }
);

// Preserve the legacy reset-password URL with the shared handler and guard.
router.post("/reset-password/:userId", authenticate, requireSuperAdmin, resetUserPassword);

export default router;
