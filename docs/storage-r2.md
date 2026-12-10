# Manara storage migration: Cloudinary → Cloudflare R2

## Runtime configuration

The backend defaults to **Cloudinary** when `STORAGE_PROVIDER` is unset.
Enabling `STORAGE_PROVIDER=r2` changes new uploads only; it does not update
previous database references. No Prisma migration is required.

The production values are stored outside the Git checkout in
`$HOME/manara-migration-config/r2.env` (mode 600):

| Variable | Purpose |
| --- | --- |
| `R2_ENDPOINT` | HTTPS R2 account S3 endpoint |
| `R2_ACCESS_KEY_ID` | Bucket-scoped credential |
| `R2_SECRET_ACCESS_KEY` | Secret credential |
| `R2_REGION` | `auto` |
| `R2_PUBLIC_BUCKET` | `manara-public-media` |
| `R2_PRIVATE_BUCKET` | `manara-private-documents` |
| `R2_PUBLIC_BASE_URL` | `https://media.manarainstitute.id` |

Keep this file separate from the active Supabase `.env`. When configuring
Compose, preserve the existing database override; add only the R2 environment
file and explicit storage provider. Do not replace the database configuration.

## Media access model

- Public site imagery (founders, fellows, hero backgrounds, projects, articles,
  library) uses the public bucket and custom domain. Object keys are random,
  content types are checked, and replacing an image creates a new URL.
- CVs and financial attachments use the **private** bucket. Database records
  store durable `r2://private/<key>` references. Authorized HR/finance API
  routes issue signed URLs that expire in five minutes; the CMS requests a new
  URL on every document click.
- New publication covers, PDFs, versions and information-media files start in
  the private bucket, even when the request also publishes content. Published
  API responses expose a stable `/api/media/published/<key>` URL. That endpoint
  verifies the exact stored reference belongs to a published record (and, for
  a version, to a published version of a published publication), then produces
  a short-lived redirect to R2. This avoids exposing a draft before its database
  transaction succeeds. CVs and finance documents are never eligible for this
  gateway. The authorized CMS receives temporary preview URLs for drafts.
- Private presigned links are bearer links: do not share or persist them.
  Expired editorial previews can be refreshed by reloading the authorized form.
  Content previously made public may already have been downloaded or cached.
- Existing Cloudinary URLs are passed through unchanged until an explicit
  verified migration replaces them. Retaining the original Cloudinary copies
  also means the previously issued Cloudinary URLs may remain accessible; the
  old private-document URLs need a separate revocation plan after verification.

## Tests

From `backend`, run `npm run build`, then
`node --test tests/r2Storage.test.cjs`. All tests use synthetic credentials and
mocked storage/database calls, without touching production.

## Deployment gates

1. Build and test the candidate image separately from the active application.
2. Verify upload, download, checksum, deletion of a generated test object,
   public domain access, and unauthenticated denial on the private bucket.
3. Verify the existing Supabase connection and Cloudinary links remain intact.
4. Inventory again before copying legacy objects so changes during migration
   do not leave files unaccounted for. Verify copies and record a reversible
   old-URL/new-reference mapping before modifying any data.
5. Preserve the private bucket's non-public configuration. Do not delete any
   existing Cloudinary objects during migration; verify the cutover first.

### C06: reference-preserving copy

`backend/tests/r2MigrationCopy.cjs` is the standalone copy utility. Run it
with the validated C05 candidate image, the server-only database and R2
environment files, and a mode-700 bind mount at `/migration-out`. It reads a
repeatable-read, read-only Supabase inventory and stops if the audited
34 references / 32 distinct URLs (27 public, 5 private) change or if any
previously unreviewed Cloudinary references are detected. It never issues
database DML. It copies only the bytes served by existing reference URLs,
not every unreferenced asset in the Cloudinary account.

Object keys are derived from the original URL and SHA-256 of the delivered
bytes. Conditional create-only writes prevent overwriting objects; retries
verify existing objects rather than replacing them. Each destination is
downloaded through its intended delivery path and compared byte-for-byte
by SHA-256. Private objects must also be absent from the public media domain.
The final mode-600 manifest is written only as complete after the source
inventory is checked again. A failed run leaves verified copies in R2 and
an incomplete manifest, with the production database still unchanged.

Never share the manifest: it contains original URLs (including private
document references), record identifiers, and R2 references. C07 must
revalidate it, preserve a backup, and update references only after the
R2-aware backend is available. The initial migration count is an audited
snapshot, not a permanent limit; genuinely new records require a reviewed
inventory before a new copy plan.

The production deployment may encounter a VPS-local modification in
`backend/package-lock.json`; handle that conflict explicitly instead of
resetting the repository or discarding local Compose/database configuration.
