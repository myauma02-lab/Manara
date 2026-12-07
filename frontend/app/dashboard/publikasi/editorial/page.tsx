"use client";

import { useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";

type Bridge = {
  load: () => Promise<unknown>;
  save: (change: unknown) => Promise<unknown>;
  openPublication: (id: string, format?: string) => void;
};

export default function EditorialPage() {
  const frame = useRef<HTMLIFrameElement>(null);
  const router = useRouter();
  function connect() {
    const win = frame.current?.contentWindow as (Window & { startEditorial?: (bridge: Bridge) => void }) | null;
    win?.startEditorial?.({
      load: async () => (await api.get("/editorial")).data,
      save: async change => (await api.post("/editorial", change)).data.entry,
      openPublication: (id, format) => {
        const base = "/dashboard/publikasi";
        router.push(id ? base + "/" + encodeURIComponent(id) : base + "/new?format=" + encodeURIComponent(format || "RESEARCH_PAPER"));
      },
    });
  }
  return <main style={{ display: "flex", flexDirection: "column", height: "100dvh" }}>
    <nav aria-label="Publikasi" style={{ background: "#142d41", padding: "8px 18px", color: "white" }}>
      <Link href="/dashboard/publikasi">← Dashboard Publikasi</Link>
    </nav>
    <iframe ref={frame} src="/ruang-editorial/index.html" title="Ruang Editorial Manara" onLoad={connect}
      style={{ flex: 1, width: "100%", border: 0 }} />
  </main>;
}
