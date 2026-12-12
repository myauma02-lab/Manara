-- MA-01: additive schema only; run using the approved migration identity.
-- Failure rolls this migration back in PostgreSQL 16/17/18.
BEGIN;

-- CreateEnum
CREATE TYPE "AcademyProvider" AS ENUM ('GOOGLE');

-- CreateEnum
CREATE TYPE "AcademySessionPurpose" AS ENUM ('LEARN', 'CMS');

-- CreateEnum
CREATE TYPE "AcademyAuthMethod" AS ENUM ('GOOGLE', 'STAFF_JWT');

-- CreateEnum
CREATE TYPE "AcademyRevisionState" AS ENUM ('DRAFT', 'REVIEW', 'RELEASED');

-- CreateEnum
CREATE TYPE "AcademyMediaKind" AS ENUM ('COVER', 'DOWNLOAD');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "UserRole" ADD VALUE 'ACADEMY_LEARNER';
ALTER TYPE "UserRole" ADD VALUE 'ACADEMY_ADMIN';

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "password" DROP NOT NULL;

-- Refuse to merge existing identities silently. The index may fail on a
-- pre-existing case-insensitive duplicate; resolve it explicitly before rollout.
CREATE UNIQUE INDEX "users_email_lower_academy_key" ON "users" (lower("email"));
ALTER TABLE "users" ADD CONSTRAINT "users_academy_password_check"
  CHECK (("role"::text IN ('ACADEMY_LEARNER','ACADEMY_ADMIN') AND "password" IS NULL)
      OR ("role"::text NOT IN ('ACADEMY_LEARNER','ACADEMY_ADMIN') AND "password" IS NOT NULL));

-- CreateTable
CREATE TABLE "academy_identities" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" "AcademyProvider" NOT NULL,
    "subject" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academy_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "purpose" "AcademySessionPurpose" NOT NULL,
    "authMethod" "AcademyAuthMethod" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "academy_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_google_attempts" (
    "id" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "bindingHash" TEXT NOT NULL,
    "nonceHash" TEXT NOT NULL,
    "codeVerifier" TEXT NOT NULL,
    "returnTo" TEXT NOT NULL,
    "purpose" "AcademySessionPurpose" NOT NULL,
    "consent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academy_google_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_courses" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "visible" BOOLEAN NOT NULL DEFAULT false,
    "publishedRevisionId" TEXT,
    "draftRevisionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academy_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_course_revisions" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "state" "AcademyRevisionState" NOT NULL DEFAULT 'DRAFT',
    "editVersion" INTEGER NOT NULL DEFAULT 1,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "content" JSONB NOT NULL,
    "authorId" TEXT NOT NULL,
    "reviewerId" TEXT,
    "publishedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "changeSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academy_course_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_lesson_identities" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "academy_lesson_identities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_series" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "visible" BOOLEAN NOT NULL DEFAULT false,
    "publishedRevisionId" TEXT,
    "draftRevisionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academy_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_series_revisions" (
    "id" TEXT NOT NULL,
    "seriesId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "state" "AcademyRevisionState" NOT NULL DEFAULT 'DRAFT',
    "editVersion" INTEGER NOT NULL DEFAULT 1,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "metadata" JSONB NOT NULL,
    "authorId" TEXT NOT NULL,
    "reviewerId" TEXT,
    "publishedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "publishedAt" TIMESTAMP(3),
    "reviewNote" TEXT,
    "changeSummary" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "academy_series_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_series_courses" (
    "id" TEXT NOT NULL,
    "seriesRevisionId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "isSynthesis" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "academy_series_courses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_media" (
    "id" TEXT NOT NULL,
    "courseId" TEXT,
    "seriesId" TEXT,
    "privateRef" TEXT NOT NULL,
    "kind" "AcademyMediaKind" NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "alt" TEXT,
    "title" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "readyAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "academy_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_enrollments" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "lastLessonId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastActivityAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academy_enrollments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_lesson_progress" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academy_lesson_progress_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "academy_quiz_attempts" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "releasedRevisionId" TEXT NOT NULL,
    "blockId" TEXT NOT NULL,
    "assessmentVersion" INTEGER NOT NULL,
    "requestId" TEXT NOT NULL,
    "answers" JSONB NOT NULL,
    "outcome" JSONB NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "academy_quiz_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "academy_identities_provider_subject_key" ON "academy_identities"("provider", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "academy_identities_userId_provider_key" ON "academy_identities"("userId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "academy_sessions_tokenHash_key" ON "academy_sessions"("tokenHash");

-- CreateIndex
CREATE INDEX "academy_sessions_userId_purpose_idx" ON "academy_sessions"("userId", "purpose");

-- CreateIndex
CREATE INDEX "academy_sessions_expiresAt_idx" ON "academy_sessions"("expiresAt");

-- CreateIndex
CREATE INDEX "academy_sessions_revokedAt_idx" ON "academy_sessions"("revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "academy_google_attempts_stateHash_key" ON "academy_google_attempts"("stateHash");

-- CreateIndex
CREATE INDEX "academy_google_attempts_expiresAt_idx" ON "academy_google_attempts"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "academy_courses_slug_key" ON "academy_courses"("slug");

-- CreateIndex
CREATE INDEX "academy_courses_visible_slug_idx" ON "academy_courses"("visible", "slug");

-- CreateIndex
CREATE INDEX "academy_courses_ownerId_updatedAt_idx" ON "academy_courses"("ownerId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "academy_courses_id_publishedRevisionId_key" ON "academy_courses"("id", "publishedRevisionId");

-- CreateIndex
CREATE UNIQUE INDEX "academy_courses_id_draftRevisionId_key" ON "academy_courses"("id", "draftRevisionId");

-- CreateIndex
CREATE INDEX "academy_course_revisions_courseId_state_idx" ON "academy_course_revisions"("courseId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "academy_course_revisions_courseId_version_key" ON "academy_course_revisions"("courseId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "academy_course_revisions_courseId_id_key" ON "academy_course_revisions"("courseId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "academy_lesson_identities_courseId_id_key" ON "academy_lesson_identities"("courseId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "academy_series_slug_key" ON "academy_series"("slug");

-- CreateIndex
CREATE INDEX "academy_series_visible_slug_idx" ON "academy_series"("visible", "slug");

-- CreateIndex
CREATE INDEX "academy_series_ownerId_updatedAt_idx" ON "academy_series"("ownerId", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "academy_series_id_publishedRevisionId_key" ON "academy_series"("id", "publishedRevisionId");

-- CreateIndex
CREATE UNIQUE INDEX "academy_series_id_draftRevisionId_key" ON "academy_series"("id", "draftRevisionId");

-- CreateIndex
CREATE INDEX "academy_series_revisions_seriesId_state_idx" ON "academy_series_revisions"("seriesId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "academy_series_revisions_seriesId_version_key" ON "academy_series_revisions"("seriesId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "academy_series_revisions_seriesId_id_key" ON "academy_series_revisions"("seriesId", "id");

-- CreateIndex
CREATE INDEX "academy_series_courses_courseId_idx" ON "academy_series_courses"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "academy_series_courses_seriesRevisionId_courseId_key" ON "academy_series_courses"("seriesRevisionId", "courseId");

-- CreateIndex
CREATE UNIQUE INDEX "academy_series_courses_seriesRevisionId_position_key" ON "academy_series_courses"("seriesRevisionId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "academy_media_privateRef_key" ON "academy_media"("privateRef");

-- CreateIndex
CREATE INDEX "academy_media_courseId_idx" ON "academy_media"("courseId");

-- CreateIndex
CREATE INDEX "academy_media_seriesId_idx" ON "academy_media"("seriesId");

-- CreateIndex
CREATE INDEX "academy_enrollments_userId_lastActivityAt_idx" ON "academy_enrollments"("userId", "lastActivityAt");

-- CreateIndex
CREATE INDEX "academy_enrollments_courseId_idx" ON "academy_enrollments"("courseId");

-- CreateIndex
CREATE UNIQUE INDEX "academy_enrollments_userId_courseId_key" ON "academy_enrollments"("userId", "courseId");

-- CreateIndex
CREATE UNIQUE INDEX "academy_enrollments_id_courseId_key" ON "academy_enrollments"("id", "courseId");

-- CreateIndex
CREATE INDEX "academy_lesson_progress_courseId_lessonId_idx" ON "academy_lesson_progress"("courseId", "lessonId");

-- CreateIndex
CREATE UNIQUE INDEX "academy_lesson_progress_enrollmentId_lessonId_key" ON "academy_lesson_progress"("enrollmentId", "lessonId");

-- CreateIndex
CREATE INDEX "academy_quiz_attempts_courseId_lessonId_idx" ON "academy_quiz_attempts"("courseId", "lessonId");

-- CreateIndex
CREATE INDEX "academy_quiz_attempts_courseId_releasedRevisionId_idx" ON "academy_quiz_attempts"("courseId", "releasedRevisionId");

-- CreateIndex
CREATE UNIQUE INDEX "academy_quiz_attempts_enrollmentId_blockId_assessmentVersio_key" ON "academy_quiz_attempts"("enrollmentId", "blockId", "assessmentVersion");

-- CreateIndex
CREATE UNIQUE INDEX "academy_quiz_attempts_enrollmentId_requestId_key" ON "academy_quiz_attempts"("enrollmentId", "requestId");

-- AddForeignKey
ALTER TABLE "academy_identities" ADD CONSTRAINT "academy_identities_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_sessions" ADD CONSTRAINT "academy_sessions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_courses" ADD CONSTRAINT "academy_courses_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_courses" ADD CONSTRAINT "academy_courses_id_publishedRevisionId_fkey" FOREIGN KEY ("id", "publishedRevisionId") REFERENCES "academy_course_revisions"("courseId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_courses" ADD CONSTRAINT "academy_courses_id_draftRevisionId_fkey" FOREIGN KEY ("id", "draftRevisionId") REFERENCES "academy_course_revisions"("courseId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_course_revisions" ADD CONSTRAINT "academy_course_revisions_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_course_revisions" ADD CONSTRAINT "academy_course_revisions_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_course_revisions" ADD CONSTRAINT "academy_course_revisions_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_course_revisions" ADD CONSTRAINT "academy_course_revisions_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_lesson_identities" ADD CONSTRAINT "academy_lesson_identities_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_series" ADD CONSTRAINT "academy_series_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_series" ADD CONSTRAINT "academy_series_id_publishedRevisionId_fkey" FOREIGN KEY ("id", "publishedRevisionId") REFERENCES "academy_series_revisions"("seriesId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_series" ADD CONSTRAINT "academy_series_id_draftRevisionId_fkey" FOREIGN KEY ("id", "draftRevisionId") REFERENCES "academy_series_revisions"("seriesId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_series_revisions" ADD CONSTRAINT "academy_series_revisions_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "academy_series"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_series_revisions" ADD CONSTRAINT "academy_series_revisions_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_series_revisions" ADD CONSTRAINT "academy_series_revisions_reviewerId_fkey" FOREIGN KEY ("reviewerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_series_revisions" ADD CONSTRAINT "academy_series_revisions_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_series_courses" ADD CONSTRAINT "academy_series_courses_seriesRevisionId_fkey" FOREIGN KEY ("seriesRevisionId") REFERENCES "academy_series_revisions"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_series_courses" ADD CONSTRAINT "academy_series_courses_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_media" ADD CONSTRAINT "academy_media_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_media" ADD CONSTRAINT "academy_media_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "academy_series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_media" ADD CONSTRAINT "academy_media_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_enrollments" ADD CONSTRAINT "academy_enrollments_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "academy_enrollments" ADD CONSTRAINT "academy_enrollments_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "academy_courses"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_enrollments" ADD CONSTRAINT "academy_enrollments_courseId_lastLessonId_fkey" FOREIGN KEY ("courseId", "lastLessonId") REFERENCES "academy_lesson_identities"("courseId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_lesson_progress" ADD CONSTRAINT "academy_lesson_progress_enrollmentId_courseId_fkey" FOREIGN KEY ("enrollmentId", "courseId") REFERENCES "academy_enrollments"("id", "courseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_lesson_progress" ADD CONSTRAINT "academy_lesson_progress_courseId_lessonId_fkey" FOREIGN KEY ("courseId", "lessonId") REFERENCES "academy_lesson_identities"("courseId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_quiz_attempts" ADD CONSTRAINT "academy_quiz_attempts_enrollmentId_courseId_fkey" FOREIGN KEY ("enrollmentId", "courseId") REFERENCES "academy_enrollments"("id", "courseId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_quiz_attempts" ADD CONSTRAINT "academy_quiz_attempts_courseId_lessonId_fkey" FOREIGN KEY ("courseId", "lessonId") REFERENCES "academy_lesson_identities"("courseId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "academy_quiz_attempts" ADD CONSTRAINT "academy_quiz_attempts_courseId_releasedRevisionId_fkey" FOREIGN KEY ("courseId", "releasedRevisionId") REFERENCES "academy_course_revisions"("courseId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE TABLE "academy_role_changes" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actorId" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "fromRole" "UserRole" NOT NULL,
  "toRole" "UserRole" NOT NULL,
  "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "academy_role_changes_scope_check" CHECK (
    "fromRole"::text IN ('ACADEMY_LEARNER','ACADEMY_ADMIN') AND
    "toRole"::text IN ('ACADEMY_LEARNER','ACADEMY_ADMIN') AND "fromRole" <> "toRole")
);
CREATE INDEX "academy_role_changes_userId_changedAt_idx" ON "academy_role_changes" ("userId","changedAt");
CREATE INDEX "academy_role_changes_actorId_changedAt_idx" ON "academy_role_changes" ("actorId","changedAt");

-- Integrity beyond Prisma's declarative model. No backfill or changes to
-- existing content rows. Course/series pointers use composite FKs above.
ALTER TABLE "academy_sessions" ADD CONSTRAINT "academy_sessions_valid_lifetime" CHECK ("expiresAt" > "createdAt");
ALTER TABLE "academy_google_attempts" ADD CONSTRAINT "academy_google_attempts_valid_lifetime" CHECK ("expiresAt" > "createdAt");
ALTER TABLE "academy_course_revisions" ADD CONSTRAINT "academy_course_revision_valid" CHECK (
  "version" > 0 AND "editVersion" > 0 AND "schemaVersion" > 0 AND
  ("state" <> 'RELEASED' OR ("publishedAt" IS NOT NULL AND "publishedById" IS NOT NULL AND "reviewerId" IS NOT NULL AND "reviewedAt" IS NOT NULL)));
ALTER TABLE "academy_series_revisions" ADD CONSTRAINT "academy_series_revision_valid" CHECK (
  "version" > 0 AND "editVersion" > 0 AND "schemaVersion" > 0 AND
  ("state" <> 'RELEASED' OR ("publishedAt" IS NOT NULL AND "publishedById" IS NOT NULL AND "reviewerId" IS NOT NULL AND "reviewedAt" IS NOT NULL)));
ALTER TABLE "academy_series_courses" ADD CONSTRAINT "academy_series_course_position_check" CHECK ("position" >= 0);
CREATE UNIQUE INDEX "academy_series_one_synthesis" ON "academy_series_courses" ("seriesRevisionId") WHERE "isSynthesis";
ALTER TABLE "academy_media" ADD CONSTRAINT "academy_media_owner_check" CHECK (
  ("courseId" IS NOT NULL AND "seriesId" IS NULL) OR ("courseId" IS NULL AND "seriesId" IS NOT NULL AND "kind" = 'COVER'));
ALTER TABLE "academy_media" ADD CONSTRAINT "academy_media_reference_check" CHECK (
  "sizeBytes" > 0 AND "privateRef" LIKE 'r2://private/academy/%');
ALTER TABLE "academy_quiz_attempts" ADD CONSTRAINT "academy_quiz_version_check" CHECK ("assessmentVersion" > 0);

-- Releasing a revision is a one-way action from REVIEW. Do not let ORM or
-- direct SQL overwrite/delete the content of any released revision.
CREATE FUNCTION public.academy_guard_released_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.state = 'RELEASED' THEN RAISE EXCEPTION 'Release requires review'; END IF;
    RETURN NEW;
  END IF;
  IF OLD.state = 'RELEASED' THEN RAISE EXCEPTION 'Released Academy revision is immutable'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.version IS DISTINCT FROM OLD.version THEN RAISE EXCEPTION 'Revision identity is immutable'; END IF;
  IF TG_TABLE_NAME = 'academy_course_revisions' THEN
    IF NEW."courseId" IS DISTINCT FROM OLD."courseId" THEN RAISE EXCEPTION 'Revision cannot move between courses'; END IF;
  ELSE
    IF NEW."seriesId" IS DISTINCT FROM OLD."seriesId" THEN RAISE EXCEPTION 'Revision cannot move between series'; END IF;
  END IF;
  IF NEW.state = 'RELEASED' AND OLD.state <> 'REVIEW' THEN RAISE EXCEPTION 'Release requires review'; END IF;
  IF TG_TABLE_NAME = 'academy_series_revisions' AND NEW.state = 'RELEASED' THEN
    PERFORM c.id FROM public.academy_series_courses sc JOIN public.academy_courses c ON c.id=sc."courseId"
      WHERE sc."seriesRevisionId"=NEW.id ORDER BY c.id FOR SHARE OF c;
    IF NOT EXISTS (SELECT 1 FROM public.academy_series_courses WHERE "seriesRevisionId"=NEW.id) OR
       EXISTS (SELECT 1 FROM public.academy_series_courses sc JOIN public.academy_courses c ON c.id=sc."courseId"
         WHERE sc."seriesRevisionId"=NEW.id AND (NOT c.visible OR c."publishedRevisionId" IS NULL)) THEN
      RAISE EXCEPTION 'Series release requires visible released courses';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER academy_immutable_course_revision BEFORE INSERT OR UPDATE OR DELETE ON public.academy_course_revisions FOR EACH ROW EXECUTE FUNCTION public.academy_guard_released_revision();
CREATE TRIGGER academy_immutable_series_revision BEFORE INSERT OR UPDATE OR DELETE ON public.academy_series_revisions FOR EACH ROW EXECUTE FUNCTION public.academy_guard_released_revision();

-- After a release, preserve permalink and last released pointer even when
-- unpublishing. A new release changes the pointer, not history.
CREATE FUNCTION public.academy_preserve_release() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF OLD."publishedRevisionId" IS NOT NULL AND (NEW.slug IS DISTINCT FROM OLD.slug OR NEW."publishedRevisionId" IS NULL) THEN
    RAISE EXCEPTION 'Released Academy permalink and history cannot be removed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER academy_course_permanent_slug BEFORE UPDATE ON public.academy_courses FOR EACH ROW EXECUTE FUNCTION public.academy_preserve_release();
CREATE TRIGGER academy_series_permanent_slug BEFORE UPDATE ON public.academy_series FOR EACH ROW EXECUTE FUNCTION public.academy_preserve_release();

-- Deferred checks see final state; publish can change revision state and both
-- pointers in the same transaction without a transient inconsistency.
CREATE FUNCTION public.academy_check_revision_pointers() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE entity_id text; p text; d text; v boolean; pstate text; dstate text;
BEGIN
  IF TG_TABLE_NAME IN ('academy_courses','academy_course_revisions') THEN
    IF TG_TABLE_NAME = 'academy_courses' THEN entity_id := NEW.id; ELSE entity_id := NEW."courseId"; END IF;
    SELECT c."publishedRevisionId", c."draftRevisionId", c.visible, p_rev.state::text, d_rev.state::text
      INTO p,d,v,pstate,dstate FROM public.academy_courses c
      LEFT JOIN public.academy_course_revisions p_rev ON p_rev.id=c."publishedRevisionId"
      LEFT JOIN public.academy_course_revisions d_rev ON d_rev.id=c."draftRevisionId" WHERE c.id=entity_id;
  ELSE
    IF TG_TABLE_NAME = 'academy_series' THEN entity_id := NEW.id; ELSE entity_id := NEW."seriesId"; END IF;
    SELECT s."publishedRevisionId", s."draftRevisionId", s.visible, p_rev.state::text, d_rev.state::text
      INTO p,d,v,pstate,dstate FROM public.academy_series s
      LEFT JOIN public.academy_series_revisions p_rev ON p_rev.id=s."publishedRevisionId"
      LEFT JOIN public.academy_series_revisions d_rev ON d_rev.id=s."draftRevisionId" WHERE s.id=entity_id;
  END IF;
  IF (v AND p IS NULL) OR (p IS NOT NULL AND pstate IS DISTINCT FROM 'RELEASED') OR
     (d IS NOT NULL AND (dstate IS NULL OR dstate NOT IN ('DRAFT','REVIEW'))) THEN
    RAISE EXCEPTION 'Invalid Academy release/draft pointer';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER academy_course_pointer_state AFTER INSERT OR UPDATE ON public.academy_courses DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.academy_check_revision_pointers();
CREATE CONSTRAINT TRIGGER academy_course_revision_pointer_state AFTER INSERT OR UPDATE ON public.academy_course_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.academy_check_revision_pointers();
CREATE CONSTRAINT TRIGGER academy_series_pointer_state AFTER INSERT OR UPDATE ON public.academy_series DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.academy_check_revision_pointers();
CREATE CONSTRAINT TRIGGER academy_series_revision_pointer_state AFTER INSERT OR UPDATE ON public.academy_series_revisions DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.academy_check_revision_pointers();

CREATE FUNCTION public.academy_guard_series_membership() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
DECLARE s text;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    SELECT state::text INTO s FROM public.academy_series_revisions WHERE id=OLD."seriesRevisionId" FOR UPDATE;
    IF s = 'RELEASED' THEN RAISE EXCEPTION 'Released series membership is immutable'; END IF;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT state::text INTO s FROM public.academy_series_revisions WHERE id=NEW."seriesRevisionId" FOR UPDATE;
    IF s = 'RELEASED' THEN RAISE EXCEPTION 'Released series membership is immutable'; END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;
CREATE TRIGGER academy_series_membership_immutable BEFORE INSERT OR UPDATE OR DELETE ON public.academy_series_courses FOR EACH ROW EXECUTE FUNCTION public.academy_guard_series_membership();

CREATE FUNCTION public.academy_attempt_released_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.academy_course_revisions WHERE id=NEW."releasedRevisionId" AND state='RELEASED') THEN
    RAISE EXCEPTION 'Quiz attempt requires released revision';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER academy_attempt_release BEFORE INSERT OR UPDATE ON public.academy_quiz_attempts FOR EACH ROW EXECUTE FUNCTION public.academy_attempt_released_only();

-- Supabase Data API must not expose Academy tables, even if default ACLs
-- grant new tables automatically. Backend role alone can use new rows; the
-- runtime application still enforces user/object authorization.
DO $$
DECLARE t text; r text; permission text;
BEGIN
  FOREACH t IN ARRAY ARRAY['academy_identities','academy_sessions','academy_google_attempts','academy_role_changes','academy_courses','academy_course_revisions','academy_lesson_identities','academy_series','academy_series_revisions','academy_series_courses','academy_media','academy_enrollments','academy_lesson_progress','academy_quiz_attempts'] LOOP
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM PUBLIC',t);
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY',t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE public.%I FROM %I',t,r);
        FOREACH permission IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'] LOOP
          IF has_table_privilege(r,format('public.%I',t),permission) THEN
            RAISE EXCEPTION 'Academy API role % retains % on %', r,permission,t;
          END IF;
        END LOOP;
      END IF;
    END LOOP;
    IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='manara_app') THEN
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.%I TO manara_app',t);
      EXECUTE format('CREATE POLICY academy_backend_only ON public.%I FOR ALL TO manara_app USING (true) WITH CHECK (true)',t);
    END IF;
  END LOOP;
  IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='manara_app') THEN
    EXECUTE 'REVOKE UPDATE, DELETE ON TABLE public.academy_role_changes FROM manara_app';
  END IF;
  FOREACH t IN ARRAY ARRAY['academy_guard_released_revision','academy_preserve_release','academy_check_revision_pointers','academy_guard_series_membership','academy_attempt_released_only'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM PUBLIC',t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
      IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('REVOKE ALL ON FUNCTION public.%I() FROM %I',t,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

COMMIT;
