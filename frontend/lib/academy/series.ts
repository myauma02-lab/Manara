import { cardDto, type CourseCard, type RevisionState } from './contracts';

export type SeriesMetadata = { title: string; summary: string; objectives: string[] };
export type SeriesCard = SeriesMetadata & { id: string; slug: string; courseCount: number };
export type SeriesCourse = CourseCard & { isSynthesis: boolean };
export type SeriesDetail = SeriesCard & { estimatedMinutes: number; courses: SeriesCourse[] };
export type SeriesMembership = {
  courseId: string;
  isSynthesis: boolean;
  course: CourseCard | null;
  title: string;
};
type RevisionSummary = { id: string; version: number; state: RevisionState; editVersion: number; title: string };
export type SeriesRow = {
  id: string; slug: string; visible: boolean; updatedAt: string;
  draft: RevisionSummary | null; released: RevisionSummary | null;
};
export type SeriesWorkspace = SeriesRow & {
  revision: RevisionSummary & { metadata: SeriesMetadata; courses: SeriesMembership[]; reviewNote: string | null };
};
export type SeriesPreview = SeriesMetadata & { id: string; slug: string; version: number; courses: SeriesMembership[] };
export type SeriesChoices = { courses: CourseCard[]; next: string | null };

function metadataDto(value: SeriesMetadata): SeriesMetadata {
  return { title: value.title, summary: value.summary, objectives: value.objectives.map(objective => objective) };
}

export function seriesCardDto(value: SeriesCard): SeriesCard {
  return { id: value.id, slug: value.slug, courseCount: value.courseCount, ...metadataDto(value) };
}

export function seriesDetailDto(value: SeriesDetail): SeriesDetail {
  return {
    ...seriesCardDto(value), estimatedMinutes: value.estimatedMinutes,
    courses: value.courses.map(course => ({ ...cardDto(course), isSynthesis: course.isSynthesis === true })),
  };
}

function revisionDto(value: RevisionSummary): RevisionSummary {
  return { id: value.id, version: value.version, state: value.state, editVersion: value.editVersion, title: value.title };
}

function membershipDto(value: SeriesMembership): SeriesMembership {
  return {
    courseId: value.courseId, isSynthesis: value.isSynthesis === true,
    title: value.title, course: value.course ? cardDto(value.course) : null,
  };
}

export function seriesRowDto(value: SeriesRow): SeriesRow {
  return {
    id: value.id, slug: value.slug, visible: value.visible === true, updatedAt: value.updatedAt,
    draft: value.draft ? revisionDto(value.draft) : null,
    released: value.released ? revisionDto(value.released) : null,
  };
}

export function seriesWorkspaceDto(value: SeriesWorkspace): SeriesWorkspace {
  const revision = value.revision;
  return {
    ...seriesRowDto(value),
    revision: {
      ...revisionDto(revision), reviewNote: revision.reviewNote,
      metadata: metadataDto(revision.metadata), courses: revision.courses.map(membershipDto),
    },
  };
}

export function seriesPreviewDto(value: SeriesPreview): SeriesPreview {
  return {
    id: value.id, slug: value.slug, version: value.version, ...metadataDto(value),
    courses: value.courses.map(membershipDto),
  };
}

export function seriesChoicesDto(value: SeriesChoices): SeriesChoices {
  return { courses: value.courses.map(cardDto), next: value.next };
}
