import { Prisma } from '@prisma/client';
import slugify from 'slugify';
import { z } from 'zod';
import { prisma } from '../utils/prisma';
import { keySchema, cardMeta, readContent } from './content';
import { courseCard, currentActor, publicSelect, publicWhere, transaction } from './courses';
import { AcademyError, canPublish } from './policy';
import type { AcademyActor } from './sessions';

const metadataSchema = z.object({
  title: z.string().trim().min(1).max(160),
  summary: z.string().trim().max(1000).default(''),
  objectives: z.array(z.string().trim().min(1).max(240)).max(8).default([]),
}).strict();

export const seriesDraftSchema = z.object({
  metadata: metadataSchema,
  courses: z.array(z.object({ courseId: keySchema, isSynthesis: z.boolean() }).strict()).max(30),
}).strict();

type Metadata = z.infer<typeof metadataSchema>;
type Membership = z.infer<typeof seriesDraftSchema>['courses'][number];
type ExpectedDraft = { draftRevisionId: string; editVersion: number };
type Db = Prisma.TransactionClient;

const summarySelect = {
  id: true, version: true, state: true, editVersion: true, metadata: true,
  reviewNote: true, publishedAt: true,
} satisfies Prisma.AcademySeriesRevisionSelect;
const memberSelect = {
  courseId: true, position: true, isSynthesis: true,
  course: { select: { ...publicSelect, visible: true } },
} satisfies Prisma.AcademySeriesCourseSelect;
const revisionSelect = {
  ...summarySelect,
  courses: { select: memberSelect, orderBy: { position: 'asc' } },
} satisfies Prisma.AcademySeriesRevisionSelect;
const seriesSelect = {
  id: true, slug: true, visible: true, updatedAt: true,
  draftRevision: { select: revisionSelect },
  publishedRevision: { select: revisionSelect },
} satisfies Prisma.AcademySeriesSelect;
type Revision = Prisma.AcademySeriesRevisionGetPayload<{ select: typeof revisionSelect }>;
type Series = Prisma.AcademySeriesGetPayload<{ select: typeof seriesSelect }>;

const unavailable = () => new AcademyError(404, 'SERIES_NOT_FOUND', 'Seri tidak ditemukan atau belum tersedia.');
const stale = () => new AcademyError(409, 'STALE_REVISION', 'Versi seri berubah. Muat ulang sebelum melanjutkan.');
const publicSeriesWhere = { visible: true, publishedRevision: { is: { state: 'RELEASED' } } } satisfies Prisma.AcademySeriesWhereInput;

export function requireSeriesEditor(actor: AcademyActor) {
  if (!canPublish(actor.role)) {
    throw new AcademyError(403, 'SERIES_EDITOR_REQUIRED', 'Izin Editor Academy diperlukan untuk mengelola seri.');
  }
}

function readMetadata(raw: unknown): Metadata {
  const parsed = metadataSchema.safeParse(raw);
  if (!parsed.success) {
    throw new AcademyError(422, 'SERIES_INVALID', 'Periksa kembali metadata seri.');
  }
  return parsed.data;
}

function revisionSummary(revision: Pick<Revision, 'id' | 'version' | 'state' | 'editVersion' | 'metadata'> | null) {
  if (!revision) return null;
  return {
    id: revision.id,
    version: revision.version,
    state: revision.state,
    editVersion: revision.editVersion,
    title: readMetadata(revision.metadata).title,
  };
}

function seriesSummary(series: Pick<Series, 'id' | 'slug' | 'visible' | 'updatedAt'> & {
  draftRevision: Parameters<typeof revisionSummary>[0];
  publishedRevision: Parameters<typeof revisionSummary>[0];
}) {
  return {
    id: series.id, slug: series.slug, visible: series.visible, updatedAt: series.updatedAt,
    draft: revisionSummary(series.draftRevision),
    released: revisionSummary(series.publishedRevision),
  };
}

function activeCourse(member: Revision['courses'][number]) {
  return member.course.visible && member.course.publishedRevision?.state === 'RELEASED'
    ? courseCard(member.course)
    : null;
}

function editorialMembers(revision: Revision) {
  return revision.courses.map(member => ({
    courseId: member.courseId,
    isSynthesis: member.isSynthesis,
    course: activeCourse(member),
    title: member.course.publishedRevision
      ? cardMeta(readContent(member.course.publishedRevision.content)).title
      : member.course.slug,
  }));
}

function workspace(series: Series) {
  const revision = series.draftRevision ?? series.publishedRevision;
  if (!revision) throw unavailable();
  return {
    ...seriesSummary(series),
    revision: {
      ...revisionSummary(revision)!,
      reviewNote: revision.reviewNote,
      metadata: readMetadata(revision.metadata),
      courses: editorialMembers(revision),
    },
  };
}

async function loadSeries(db: Db, id: string) {
  const series = await db.academySeries.findUnique({ where: { id }, select: seriesSelect });
  if (!series) throw unavailable();
  return series;
}

function draftOf(series: Series, expected: ExpectedDraft) {
  const draft = series.draftRevision;
  if (!draft || draft.id !== expected.draftRevisionId || draft.editVersion !== expected.editVersion) throw stale();
  return draft;
}

async function editSeries<T>(actor: AcademyActor, id: string, apply: (db: Db, series: Series) => Promise<T>) {
  return transaction(async db => {
    requireSeriesEditor(await currentActor(db, actor, 'CMS'));
    await db.$queryRaw`SELECT id FROM public.academy_series WHERE id = ${id} FOR UPDATE`;
    return apply(db, await loadSeries(db, id));
  });
}

export async function listSeriesCms(actor: AcademyActor) {
  requireSeriesEditor(actor);
  const rows = await prisma.academySeries.findMany({
    select: {
      id: true, slug: true, visible: true, updatedAt: true,
      draftRevision: { select: summarySelect },
      publishedRevision: { select: summarySelect },
    },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
    take: 100,
  });
  return rows.map(seriesSummary);
}

export async function seriesWorkspace(actor: AcademyActor, id: string) {
  requireSeriesEditor(actor);
  return workspace(await loadSeries(prisma, id));
}

export async function seriesCourseChoices(actor: AcademyActor, query: string, after?: string) {
  requireSeriesEditor(actor);
  const rows = await prisma.academyCourse.findMany({
    where: {
      ...publicWhere,
      ...(after ? { id: { gt: after } } : {}),
      ...(query ? { OR: [
        { slug: { contains: slugify(query, { lower: true, strict: true }) || query, mode: 'insensitive' } },
        { publishedRevision: { is: { content: { path: ['metadata', 'title'], string_contains: query } } } },
      ] } : {}),
    },
    select: publicSelect,
    orderBy: { id: 'asc' },
    take: 31,
  });
  return { courses: rows.slice(0, 30).map(courseCard), next: rows.length > 30 ? rows[29].id : null };
}

export async function createSeries(actor: AcademyActor, title: string, requestedSlug?: string) {
  const slug = requestedSlug || slugify(title, { lower: true, strict: true, trim: true }).slice(0, 96).replace(/-+$/, '');
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new AcademyError(422, 'SLUG_INVALID', 'Slug seri tidak valid.');
  return transaction(async db => {
    const editor = await currentActor(db, actor, 'CMS');
    requireSeriesEditor(editor);
    if (await db.academySeries.findUnique({ where: { slug }, select: { id: true } })) {
      throw new AcademyError(409, 'SLUG_TAKEN', 'Slug seri sudah digunakan.');
    }
    const series = await db.academySeries.create({ data: { slug, ownerId: editor.id } });
    const revision = await db.academySeriesRevision.create({
      data: { seriesId: series.id, version: 1, authorId: editor.id, metadata: { title, summary: '', objectives: [] } },
    });
    await db.academySeries.update({ where: { id: series.id }, data: { draftRevisionId: revision.id } });
    return workspace(await loadSeries(db, series.id));
  });
}

async function setMembers(db: Db, revisionId: string, members: Membership[]) {
  await db.academySeriesCourse.deleteMany({ where: { seriesRevisionId: revisionId } });
  if (members.length) {
    await db.academySeriesCourse.createMany({
      data: members.map(({ courseId, isSynthesis }, position) => ({
        seriesRevisionId: revisionId, courseId, isSynthesis, position,
      })),
    });
  }
}

async function requireReleasedCourses(db: Db, courseIds: string[]) {
  if (!courseIds.length) return;
  // Serialize with course unpublish and use the same lock order as the release trigger.
  await db.$queryRaw`
    SELECT id FROM public.academy_courses WHERE id IN (${Prisma.join(courseIds)})
    ORDER BY id FOR SHARE
  `;
  const available = await db.academyCourse.count({ where: { ...publicWhere, id: { in: courseIds } } });
  if (available !== courseIds.length) {
    throw new AcademyError(422, 'SERIES_COURSE_UNAVAILABLE', 'Seri hanya dapat diterbitkan dengan kursus yang terbit aktif.');
  }
}

export async function saveSeries(actor: AcademyActor, id: string, expected: ExpectedDraft, input: z.infer<typeof seriesDraftSchema>) {
  return editSeries(actor, id, async (db, series) => {
    const draft = draftOf(series, expected);
    if (draft.state !== 'DRAFT') throw new AcademyError(409, 'STATE_CONFLICT', 'Kembalikan seri ke draf untuk mengedit.');
    const ids = input.courses.map(course => course.courseId);
    if (new Set(ids).size !== ids.length || input.courses.filter(course => course.isSynthesis).length > 1) {
      throw new AcademyError(422, 'SERIES_INVALID', 'Gunakan referensi unik dan maksimal satu kursus sintesis.');
    }
    const existing = new Set(draft.courses.map(course => course.courseId));
    await requireReleasedCourses(db, ids.filter(courseId => !existing.has(courseId)));
    await setMembers(db, draft.id, input.courses);
    await db.academySeriesRevision.update({
      where: { id: draft.id },
      data: { metadata: input.metadata, editVersion: { increment: 1 } },
    });
    await db.academySeries.update({ where: { id }, data: { updatedAt: new Date() } });
    return workspace(await loadSeries(db, id));
  });
}

export async function reviseSeries(actor: AcademyActor, id: string, publishedRevisionId: string) {
  return editSeries(actor, id, async (db, series) => {
    const released = series.publishedRevision;
    if (series.draftRevision || !released || released.id !== publishedRevisionId) throw stale();
    const revision = await db.academySeriesRevision.create({
      data: { seriesId: id, version: released.version + 1, authorId: actor.id, metadata: readMetadata(released.metadata) },
    });
    await setMembers(db, revision.id, released.courses);
    await db.academySeries.update({ where: { id }, data: { draftRevisionId: revision.id } });
    return workspace(await loadSeries(db, id));
  });
}

export async function transitionSeries(actor: AcademyActor, id: string, expected: ExpectedDraft, action: 'submit-review' | 'return' | 'publish', note?: string) {
  return editSeries(actor, id, async (db, series) => {
    const draft = draftOf(series, expected);
    if (draft.state !== (action === 'submit-review' ? 'DRAFT' : 'REVIEW')) {
      throw new AcademyError(409, 'STATE_CONFLICT', 'Status draf seri tidak sesuai tindakan.');
    }
    if (action !== 'return') {
      const metadata = readMetadata(draft.metadata);
      if (!metadata.summary || !metadata.objectives.length || !draft.courses.length) {
        throw new AcademyError(422, 'SERIES_INVALID', 'Isi ringkasan, tujuan belajar, dan minimal satu kursus terbit.');
      }
      await requireReleasedCourses(db, draft.courses.map(course => course.courseId));
    }

    const now = new Date();
    let change: Prisma.AcademySeriesRevisionUncheckedUpdateInput;
    if (action === 'return') {
      change = { state: 'DRAFT', reviewNote: note, reviewerId: actor.id, reviewedAt: now };
    } else if (action === 'submit-review') {
      change = { state: 'REVIEW', reviewNote: null, reviewerId: null, reviewedAt: null };
    } else {
      change = { state: 'RELEASED', reviewerId: actor.id, reviewedAt: now, publishedAt: now, publishedById: actor.id };
    }
    await db.academySeriesRevision.update({ where: { id: draft.id }, data: { ...change, editVersion: { increment: 1 } } });
    await db.academySeries.update({
      where: { id },
      data: action === 'publish'
        ? { visible: true, publishedRevisionId: draft.id, draftRevisionId: null }
        : { updatedAt: now },
    });
    return workspace(await loadSeries(db, id));
  });
}

export async function unpublishSeries(actor: AcademyActor, id: string, publishedRevisionId: string) {
  return editSeries(actor, id, async (db, series) => {
    if (series.publishedRevision?.id !== publishedRevisionId) throw stale();
    await db.academySeries.update({ where: { id }, data: { visible: false } });
    return workspace(await loadSeries(db, id));
  });
}

export async function previewSeries(actor: AcademyActor, id: string, expected: ExpectedDraft) {
  requireSeriesEditor(actor);
  const series = await loadSeries(prisma, id);
  const revision = draftOf(series, expected);
  return {
    id, slug: series.slug, version: revision.version,
    ...readMetadata(revision.metadata),
    courses: editorialMembers(revision),
  };
}

export async function publicSeriesList() {
  const rows = await prisma.academySeries.findMany({
    where: publicSeriesWhere,
    select: {
      id: true, slug: true,
      publishedRevision: { select: {
        metadata: true,
        _count: { select: { courses: { where: { course: publicWhere } } } },
      } },
    },
    orderBy: [{ publishedRevision: { publishedAt: 'desc' } }, { id: 'asc' }],
    take: 100,
  });
  return rows.map(row => ({
    id: row.id, slug: row.slug,
    ...readMetadata(row.publishedRevision!.metadata),
    courseCount: row.publishedRevision!._count.courses,
  }));
}

export async function publicSeries(slug: string) {
  const series = await prisma.academySeries.findFirst({
    where: { ...publicSeriesWhere, slug },
    select: { id: true, slug: true, publishedRevision: { select: revisionSelect } },
  });
  if (!series?.publishedRevision) throw unavailable();
  const revision = series.publishedRevision;
  const courses = revision.courses.flatMap(member => {
    const course = activeCourse(member);
    return course ? [{ ...course, isSynthesis: member.isSynthesis }] : [];
  });
  return {
    id: series.id, slug: series.slug, ...readMetadata(revision.metadata),
    courseCount: courses.length,
    estimatedMinutes: courses.reduce((minutes, course) => minutes + course.estimatedMinutes, 0),
    courses,
  };
}

export async function publicCourseSeries(courseId: string) {
  const memberships = await prisma.academySeriesCourse.findMany({
    where: {
      courseId, course: publicWhere,
      seriesRevision: { state: 'RELEASED', publishedFor: { is: { visible: true } } },
    },
    select: {
      isSynthesis: true,
      seriesRevision: { select: { metadata: true, series: { select: { slug: true } } } },
    },
    orderBy: [{ seriesRevision: { publishedAt: 'desc' } }, { id: 'asc' }],
    take: 30,
  });
  return memberships.map(member => ({
    slug: member.seriesRevision.series.slug,
    title: readMetadata(member.seriesRevision.metadata).title,
    isSynthesis: member.isSynthesis,
  }));
}
