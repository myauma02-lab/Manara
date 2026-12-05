"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { api, publicationsApi } from "@/lib/api";

type LegacyPaper = {
  id: string;
  title: string;
  abstract: string;
  authors: string[];
  status: string;
  year?: number | null;
  pdfUrl?: string | null;
};

export default function LegacyResearchPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [paper, setPaper] = useState<LegacyPaper | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    setPaper(null);
    setError("");
    setLoading(true);

    const resolvePaper = async () => {
      try {
        await publicationsApi.adminGet(id);
        if (active) router.replace(`/admin/publikasi/${encodeURIComponent(id)}`);
        return;
      } catch (err: any) {
        if (!active) return;
        if (err.response?.status !== 404) {
          setError(err.response?.data?.message || "Gagal memuat publikasi");
          setLoading(false);
          return;
        }
      }

      // An ID from the older ResearchPaper table must be viewed separately.
      // Never attempt to update an unrelated Publication using that ID.
      try {
        const response = await api.get(`/research/admin/${encodeURIComponent(id)}`);
        if (active) setPaper(response.data.data);
      } catch (err: any) {
        if (active) setError(err.response?.data?.message || "Gagal memuat arsip paper");
      } finally {
        if (active) setLoading(false);
      }
    };

    void resolvePaper();
    return () => { active = false; };
  }, [id, router]);

  const pdf = paper?.pdfUrl && /^https?:\/\//i.test(paper.pdfUrl) ? paper.pdfUrl : null;

  return (
    <div style={{ padding: "clamp(18px,4vw,40px)", maxWidth: 840, color: "#173642" }}>
      <Link href="/admin/publikasi" style={{ color: "#266c87" }}>← Kembali ke Publikasi</Link>
      {loading ? <p role="status" style={{ marginTop: 24 }}>Memuat publikasi…</p>
        : error ? <p role="alert" style={{ marginTop: 24, color: "#bd3030" }}>{error}</p>
          : paper && <article style={{ background: "#fff", border: "1px solid #dce6e8", borderRadius: 8, padding: 24, marginTop: 24 }}>
            <p style={{ color: "#657e86", fontSize: 13 }}>Arsip Research Paper · {paper.status}</p>
            <h1 style={{ fontSize: "clamp(24px,4vw,34px)", margin: "10px 0" }}>{paper.title}</h1>
            <p>{paper.authors?.join(", ")}{paper.year ? ` · ${paper.year}` : ""}</p>
            <h2 style={{ marginTop: 24, fontSize: 18 }}>Abstrak</h2>
            <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.75 }}>{paper.abstract}</p>
            {pdf && <p style={{ marginTop: 16 }}><a href={pdf} target="_blank" rel="noopener noreferrer" style={{ color: "#266c87" }}>Buka PDF arsip</a></p>}
            <p style={{ marginTop: 24, color: "#657e86", fontSize: 13 }}>Arsip ini dapat dibaca. Kelola naskah baru melalui CMS Publikasi.</p>
            <Link href="/admin/publikasi/new?format=RESEARCH_PAPER" style={{ display: "inline-block", marginTop: 12, color: "#266c87" }}>Buat Research Paper</Link>
          </article>}
    </div>
  );
}
