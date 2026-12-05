import { NextResponse } from "next/server";
import { ServerApiError, serverPublicationsApi } from "../../../lib/server-api";

type PublicationType = "ARTICLE" | "PAPER" | "JOURNAL";

const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.manarainstitute.id").replace(/\/$/, "");
export const dynamic = "force-dynamic";

const canonicalPath: Record<PublicationType, (slug: string) => string> = {
  ARTICLE: slug => `/publikasi/artikel/${encodeURIComponent(slug)}`,
  PAPER: slug => `/publikasi/paper/${encodeURIComponent(slug)}`,
  JOURNAL: slug => `/publikasi/journal/${encodeURIComponent(slug)}`,
};

function notFoundResponse() {
  return new NextResponse("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ code: string }> }
) {
  const { code: rawCode } = await params;
  const code = rawCode.toUpperCase();
  if (!/^MNR-[A-Z]{2,5}-\d{4,}$/.test(code)) {
    return notFoundResponse();
  }

  try {
    const publication = await serverPublicationsApi.byCode(code);
    if (!publication) return notFoundResponse();

    return NextResponse.redirect(
      new URL(canonicalPath[publication.type](publication.slug), SITE_URL),
      308
    );
  } catch (error) {
    return new NextResponse("Layanan publikasi sementara tidak tersedia. Silakan coba kembali.", {
      status: error instanceof ServerApiError ? error.status : 502,
      headers: { "Cache-Control": "no-store", "Retry-After": "60", "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
