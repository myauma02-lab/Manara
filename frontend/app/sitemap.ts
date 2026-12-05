import { MetadataRoute } from "next";
import { serverPublicationsApi, serverSitemapFounders } from "../lib/server-api";

const BASE = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.manarainstitute.id").replace(/\/$/, "");
// Generate only from a complete response, at request time. A temporary
// failure must not publish a partial XML sitemap with HTTP 200.
export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [articles, papers, journals, founders] = await Promise.all([
    serverPublicationsApi.listAll("ARTICLE"),
    serverPublicationsApi.listAll("PAPER"),
    serverPublicationsApi.listAll("JOURNAL"),
    serverSitemapFounders(),
  ]);

  const static_: MetadataRoute.Sitemap = [
    { url: BASE, changeFrequency: "weekly", priority: 1 },
    { url: `${BASE}/tentang/manara`, changeFrequency: "monthly", priority: 0.9 },
    { url: `${BASE}/tentang/manifesto`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/tentang/founder`, changeFrequency: "monthly", priority: 0.8 },
    { url: `${BASE}/publikasi`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${BASE}/publikasi/journal`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE}/layanan`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE}/layanan/research`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE}/layanan/media`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${BASE}/manapeople`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${BASE}/cari`, changeFrequency: "monthly", priority: 0.5 },
  ];

  return [
    ...static_,
    ...articles.map((a: any) => ({
      url: `${BASE}/publikasi/artikel/${encodeURIComponent(a.slug)}`,
      lastModified: new Date(a.updatedAt || a.publishedAt || new Date()),
      changeFrequency: "monthly" as const,
      priority: a.isFeatured ? 0.9 : 0.7,
    })),
    ...papers.map((p: any) => ({
      url: `${BASE}/publikasi/paper/${encodeURIComponent(p.slug)}`,
      lastModified: new Date(p.updatedAt || new Date()),
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    ...journals.map((j: any) => ({
      url: `${BASE}/publikasi/journal/${encodeURIComponent(j.slug)}`,
      lastModified: new Date(j.updatedAt || new Date()),
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    ...founders.filter((f: any) => f.slug).map((f: any) => ({
      url: `${BASE}/tentang/founder/${f.slug}`,
      changeFrequency: "monthly" as const,
      priority: 0.6,
    })),
  ];
}
