import type { Prisma } from "@prisma/client";

// Explicit public projections. Never return an entire database row from a
// public endpoint: new private columns must not silently become public.
export const publicProjectSelect = {
  id: true, title: true, slug: true, description: true, coverImage: true,
  status: true, category: true, tags: true, startDate: true, endDate: true,
  progress: true, isFeatured: true, relatedPubs: true, location: true,
  createdAt: true, updatedAt: true,
} satisfies Prisma.ProjectSelect;

export const publicFellowSelect = {
  id: true, name: true, slug: true, title: true, position: true,
  expertise: true, institution: true, bio: true, photo: true, order: true,
  socialLinks: true,
} satisfies Prisma.FellowSelect;

export const publicFounderSelect = {
  id: true, name: true, slug: true, role: true, bio: true, photo: true,
  order: true, researchInterests: true, institution: true, socialLinks: true,
} satisfies Prisma.FounderSelect;

// JSON fields also need projection: only known public profile links, no
// arbitrary nested metadata, javascript: URLs, or credential-bearing URLs.
export function publicProfile<T extends { socialLinks: unknown }>(record: T): T {
  const links: Record<string, string> = {};
  if (record.socialLinks && typeof record.socialLinks === "object" && !Array.isArray(record.socialLinks)) {
    const source = record.socialLinks as Record<string, unknown>;
    for (const key of ["linkedin", "twitter", "instagram", "website", "facebook", "youtube"]) {
      const value = source[key];
      if (typeof value !== "string") continue;
      try {
        const url = new URL(value);
        if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) links[key] = value;
      } catch { /* invalid URLs are not public links */ }
    }
  }
  return { ...record, socialLinks: links };
}
