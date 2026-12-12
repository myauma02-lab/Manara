const { readFileSync } = require('node:fs');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

async function main() {
  const database = new URL(process.env.DATABASE_URL ?? '');
  const site = new URL(process.env.ACADEMY_SITE_ORIGIN ?? '');
  if (database.hostname !== 'postgres' || database.pathname !== '/manara_academy_staging'
    || database.username !== 'manara_app' || site.protocol !== 'https:'
    || ['manarainstitute.id', 'www.manarainstitute.id', 'api.manarainstitute.id'].includes(site.hostname)) {
    throw new Error('Gunakan database, role, dan origin khusus staging.');
  }
  const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  if (!/^[\x21-\x7e]{16,72}$/.test(password)) throw new Error('Gunakan kata sandi staging 16–72 karakter ASCII tanpa spasi.');
  const prisma = new PrismaClient({ log: [] });
  try {
    const email = 'pimpinan-uat@example.invalid';
    if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new Error('Akun uji sudah ada. Gunakan kredensial yang ditetapkan sebelumnya.');
    }
    await prisma.user.create({
      data: { email, name: 'Pimpinan UAT', role: 'SEKJEN', password: await bcrypt.hash(password, 12) },
      select: { id: true },
    });
    console.log('Akun staf staging dibuat untuk pimpinan-uat@example.invalid.');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => {
  console.error(error instanceof Error && !error.code ? error.message : 'Bootstrap akun staging gagal.');
  process.exitCode = 1;
});
