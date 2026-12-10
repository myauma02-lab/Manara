"use client";

import { useState, type CSSProperties, type ReactNode } from "react";
import { api } from "@/lib/api";

// Request a fresh, authorized document URL on each click instead of keeping
// expired signed URLs in the UI. The JWT stays in the normal API request.
export default function ProtectedFileLink({ endpoint, style, children, label }: {
  endpoint: string;
  style?: CSSProperties;
  children: ReactNode;
  label?: string;
}) {
  const [busy, setBusy] = useState(false);
  async function openFile() {
    if (busy) return;
    setBusy(true);
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    try {
      const response = await api.get(endpoint);
      const url = new URL(response.data.url);
      if (url.protocol !== "https:") throw new Error("URL file tidak valid");
      if (tab) tab.location.replace(url.href);
      else window.location.assign(url.href);
    } catch {
      tab?.close();
      window.alert("Dokumen tidak dapat dibuka. Periksa akses atau coba kembali.");
    } finally {
      setBusy(false);
    }
  }
  return <button type="button" disabled={busy} aria-label={label} onClick={openFile}
    style={{ border: 0, padding: 0, background: "none", cursor: busy ? "wait" : "pointer", font: "inherit", textAlign: "left", ...style }}>
    {busy ? "Memuat…" : children}
  </button>;
}
