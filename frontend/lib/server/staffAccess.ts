// Never infer a staff role from localStorage or decode an unverified token.
// The existing Express /auth/me performs signature, audience, live user and
// staff-role checks. The URL is configuration, never supplied by the request.
export async function authorizeSkunkworks(request: Request): Promise<{ ok: true; id: string } | { ok: false; status: number }> {
  const token = request.headers.get("authorization")?.match(/^Bearer ([^\s]+)$/i)?.[1];
  if (!token || token.length > 4096) return { ok: false, status: 401 };
  try {
    const configured = process.env.INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL;
    if (!configured) return { ok: false, status: 503 };
    const base = new URL(configured);
    const secure = base.protocol === "https:" || (base.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]", "backend"].includes(base.hostname));
    if (!secure || base.username || base.password || base.search || base.hash) {
      return { ok: false, status: 503 };
    }
    const url = `${base.toString().replace(/\/$/, "")}/auth/me`;
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000),
    });
    if (response.status === 401 || response.status === 403) return { ok: false, status: response.status };
    if (!response.ok) return { ok: false, status: 503 };
    const data = await response.json();
    const user = data?.user;
    if (data?.success !== true || typeof user?.id !== "string" || !user.id || !["SUPERADMIN", "SEKJEN"].includes(user.role)) {
      return { ok: false, status: 403 };
    }
    return { ok: true, id: user.id };
  } catch {
    return { ok: false, status: 503 };
  }
}
