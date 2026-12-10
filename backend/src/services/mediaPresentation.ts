import { authorizedMediaUrl, publishedMediaUrl } from "./r2Storage";

type Access = "public" | "authorized";

// Database values are durable references. Only the authorized response gets
// a short-lived bearer URL; the stored value is never replaced by a signed URL.
export async function presentPublicationMedia<T>(record: T, access: Access): Promise<T> {
  if (!record || typeof record !== "object") return record;
  const source = record as Record<string, any>;
  const result = { ...source };
  for (const [field, prefix] of [["coverImage", "publications/cover"], ["pdfUrl", "publications/pdf"]] as const) {
    if (typeof source[field] === "string") {
      result[field] = access === "public" ? publishedMediaUrl(source[field]) : await authorizedMediaUrl(source[field], [prefix]);
    }
  }
  if (Array.isArray(source.versions)) {
    result.versions = await Promise.all(source.versions.map((version: unknown) => presentPublicationMedia(version, access)));
  }
  if (access === "authorized" && source.draftData && typeof source.draftData === "object" && !Array.isArray(source.draftData)) {
    result.draftData = await presentPublicationMedia(source.draftData, access);
  }
  return result as T;
}

export async function presentInfoMedia<T>(record: T, access: Access): Promise<T> {
  if (!record || typeof record !== "object") return record;
  const source = record as Record<string, any>;
  const result = { ...source };
  for (const [field, prefix] of [["coverImage", "info/cover"], ["fileUrl", "info/pdf"]] as const) {
    if (typeof source[field] === "string") {
      result[field] = access === "public" ? publishedMediaUrl(source[field]) : await authorizedMediaUrl(source[field], [prefix]);
    }
  }
  return result as T;
}

export async function presentApplicantMedia<T extends { cvUrl: string | null }>(record: T): Promise<T> {
  return { ...record, cvUrl: await authorizedMediaUrl(record.cvUrl, ["applications"]) };
}

export async function presentFinanceMedia<T extends { attachment: string | null }>(record: T): Promise<T> {
  return { ...record, attachment: await authorizedMediaUrl(record.attachment, ["finance/attachments"]) };
}
