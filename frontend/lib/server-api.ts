// lib/server-api.ts
// Dipakai HANYA di Server Components dan generateMetadata
// Tidak pakai axios karena axios tidak optimal di server

const API_URL =
  process.env.NEXT_PUBLIC_API_URL ||
  "https://api.manarainstitute.id/api";

async function serverFetch<T>(
  path: string,
  options?: RequestInit
): Promise<T | null> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      ...options,
      next: { revalidate: 60 }, // cache 60 detik
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.data ?? null;
  } catch {
    return null;
  }
}

async function serverFetchPayload<T>(path: string): Promise<T | null> {
  try {
    const res = await fetch(`${API_URL}${path}`, {
      next: { revalidate: 60 },
    });
    if (!res.ok) return null;
    return await res.json() as T;
  } catch {
    return null;
  }
}

// ── Publications: a genuine 404 is different from an unavailable API ──
export class ServerApiError extends Error {
  constructor(readonly status: 502 | 503, message: string) {
    super(message);
    this.name = "ServerApiError";
  }
}

type PublicationType = "ARTICLE" | "PAPER" | "JOURNAL";
type PublicationRoute = { slug: string; type: PublicationType };
type ApiPayload = { success: true; data: unknown; pagination?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isPublicationRoute(value: unknown): value is PublicationRoute {
  return isRecord(value) && typeof value.slug === "string" && !!value.slug.trim() &&
    value.slug !== "." && value.slug !== ".." &&
    (value.type === "ARTICLE" || value.type === "PAPER" || value.type === "JOURNAL");
}

function isPublicationRecord(value: unknown): value is PublicationRoute & { id: string; title: string } {
  return isRecord(value) && typeof value.id === "string" && !!value.id &&
    typeof value.title === "string" && !!value.title.trim() && isPublicationRoute(value);
}

async function strictPayload(path: string, { allowNotFound = false, fresh = false } = {}): Promise<ApiPayload | null> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...(fresh ? { cache: "no-store" } : { next: { revalidate: 60 } }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new ServerApiError(503, "API tidak dapat dihubungi");
  }
  if (response.status === 404 && allowNotFound) return null;
  if (!response.ok) {
    throw new ServerApiError([429, 503, 504].includes(response.status) ? 503 : 502, `API merespons HTTP ${response.status}`);
  }
  let payload: unknown;
  try { payload = await response.json(); }
  catch { throw new ServerApiError(502, "Respons API bukan JSON yang valid"); }
  if (!isRecord(payload) || payload.success !== true || !("data" in payload))
    throw new ServerApiError(502, "Struktur respons API tidak valid");
  return payload as ApiPayload;
}

function publicationList(payload: ApiPayload, type?: string): any[] {
  if (!Array.isArray(payload.data) || !payload.data.every(item => isPublicationRecord(item) && (!type || item.type === type)))
    throw new ServerApiError(502, "Data daftar publikasi tidak valid");
  return payload.data;
}

export const serverPublicationsApi = {
  async detail(slug: string): Promise<any | null> {
    const payload = await strictPayload(`/publications/${encodeURIComponent(slug)}`, { allowNotFound: true });
    if (!payload) return null;
    if (!isPublicationRecord(payload.data)) throw new ServerApiError(502, "Data detail publikasi tidak valid");
    return payload.data;
  },

  async byCode(code: string): Promise<PublicationRoute | null> {
    const payload = await strictPayload(`/publications/code/${encodeURIComponent(code)}`, { allowNotFound: true, fresh: true });
    if (!payload) return null;
    if (!isPublicationRoute(payload.data)) throw new ServerApiError(502, "Data permalink tidak valid");
    return payload.data;
  },

  async list(params?: Record<string, string>): Promise<any[]> {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    const payload = await strictPayload(`/publications${qs}`);
    return publicationList(payload, params?.type);
  },

  async listAll(type: PublicationType): Promise<any[]> {
    const items: any[] = [];
    const seen = new Set<string>();
    const limit = 50;
    let expectedTotal: number | undefined;
    // Never return a partial catalogue, including when page 2+ fails or
    // changes between requests. Avoid mixing cached pages from different times.
    for (let page = 1; page <= 100; page++) {
      const payload = await strictPayload(
        `/publications?${new URLSearchParams({ type, page: String(page), limit: String(limit) })}`,
        { fresh: true },
      );
      const data = publicationList(payload, type);
      const pagination = payload.pagination;
      if (!isRecord(pagination) || typeof pagination.total !== "number" ||
        !Number.isSafeInteger(pagination.total) || pagination.total < 0 ||
        pagination.page !== page || pagination.limit !== limit ||
        pagination.pages !== Math.ceil(pagination.total / limit))
        throw new ServerApiError(502, "Informasi halaman publikasi tidak valid");

      expectedTotal ??= pagination.total;
      if (expectedTotal > limit * 100)
        throw new ServerApiError(503, "Daftar publikasi melebihi kapasitas pengambilan saat ini");
      const expectedLength = Math.min(limit, Math.max(0, expectedTotal - (page - 1) * limit));
      if (pagination.total !== expectedTotal || data.length !== expectedLength)
        throw new ServerApiError(503, "Daftar publikasi berubah saat dimuat");
      for (const item of data) {
        if (seen.has(item.id)) throw new ServerApiError(502, "Publikasi duplikat dalam daftar");
        seen.add(item.id);
        items.push(item);
      }
      if (items.length === expectedTotal) return items;
    }
    throw new ServerApiError(503, "Daftar publikasi belum dapat dimuat seluruhnya");
  },
};

// A sitemap must not silently omit founders when the API fails either.
export async function serverSitemapFounders(): Promise<any[]> {
  const payload = await strictPayload("/founders", { fresh: true });
  if (!Array.isArray(payload.data)) throw new ServerApiError(502, "Daftar founder tidak valid");
  return payload.data;
}

// ── Projects ──────────────────────────────────────────
export const serverProjectsApi = {
  detail: (slug: string) =>
    serverFetch<any>(`/projects/${slug}`),

  list: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return serverFetch<any[]>(`/projects${qs}`);
  },
};

// ── Info (Pusat Informasi) ────────────────────────────
export const serverInfoApi = {
  detail: (slug: string) =>
    serverFetch<any>(`/info/${slug}`),
};

// ── Settings ──────────────────────────────────────────
export const serverSettingsApi = {
  get: () =>
    serverFetch<Record<string, string>>("/settings", {
      next: { revalidate: 3600 },
    }),
};

// ── Founders ──────────────────────────────────────────
export const serverFoundersApi = {
  list: () => serverFetch<any[]>("/founders"),
  detail: (slug: string) => serverFetch<any>(`/founders/${slug}`),
};

export const serverFellowsApi = {
  list: () => serverFetch<any[]>("/fellows"),
};

export const serverHomepageStatsApi = {
  get: async () => {
    const [publications, fellows] = await Promise.all([
      serverFetchPayload<{ pagination?: { total?: number } }>("/publications?limit=1"),
      serverFellowsApi.list(),
    ]);
    return {
      publicationCount: publications?.pagination?.total ?? null,
      fellowCount: fellows?.length ?? null,
    };
  },
};
