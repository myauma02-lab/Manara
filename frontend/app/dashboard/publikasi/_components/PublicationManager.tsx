"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { publicationsApi } from "@/lib/api";
import { useAuthStore } from "@/lib/store/authStore";
import { confirmDraftAction, draftActionFor, draftLabel, executeDraftAction, type DraftAction } from "./draftActions";

const FORMATS = [
  ["EDITORIAL_NOTE", "Editorial Note"], ["RESEARCH_PAPER", "Research Paper"],
  ["PERSPECTIVE", "Perspective"], ["POLICY_BRIEF", "Policy Brief"],
  ["WORKING_PAPER", "Working Paper"],
] as const;
const STATUSES = [["DRAFT", "Draf"], ["REVIEW", "Dalam reviu"], ["PUBLISHED", "Terbit"], ["ARCHIVED", "Arsip"]] as const;
// Keep the actions reachable when the table is wider than the workspace.
const ACTION_COLUMN: React.CSSProperties = { position: "sticky", right: 0, zIndex: 1, background: "#f4f7f7", minWidth: 128, padding: "8px" };

export default function PublicationManager({ basePath }: { basePath: string }) {
  const { user } = useAuthStore();
  const [items, setItems] = useState<any[]>([]);
  const [format, setFormat] = useState("");
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    publicationsApi.adminList({ format: format || undefined, status: status || undefined, search: search || undefined, page, limit: 20 })
      .then(response => { if (active) {
        const nextPages = Math.max(1, response.data.pagination?.pages || 1);
        setItems(response.data.data || []); setPages(nextPages);
        if (page > nextPages) setPage(nextPages);
      } })
      .catch(() => { if (active) { setItems([]); setError("Daftar publikasi tidak dapat dimuat. Silakan coba kembali."); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [format, status, search, page, refresh]);

  const removeDraft = async (item: any, action: DraftAction) => {
    if (deleting || draftActionFor(item, user) !== action || !confirmDraftAction(item, action)) return;
    setDeleting(item.id); setError(""); setNotice("");
    try {
      const response = await executeDraftAction(item.id, action);
      setItems(previous => action !== "discard" ? previous.filter(row => row.id !== item.id) : previous.map(row => row.id === item.id ? { ...row, draftData: null } : row));
      setNotice(response.data.message || "Draf berhasil dihapus.");
      setRefresh(value => value + 1);
    } catch (err: any) { setError(err.response?.data?.message || "Draf tidak dapat dihapus. Silakan coba kembali."); }
    finally { setDeleting(null); }
  };
  return <div style={{ padding: "clamp(18px,4vw,40px)", color: "#173642" }}>
    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 18 }}>
      <div><h1 style={{ fontSize: "clamp(27px,4vw,40px)", marginBottom: 4 }}>Publikasi</h1><p>Kelola lima format dalam satu alur editorial.</p></div>
      <Link href={`${basePath}/new`} style={{ background: "#266c87", color: "white", padding: "11px 18px", textDecoration: "none", borderRadius: 5 }}>+ Buat publikasi</Link>
    </div>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "25px 0" }}>
      {basePath === "/admin/publikasi" && <Link href="/dashboard/publikasi/editorial" style={{ color: "#266c87", padding: "7px 10px" }}>Ruang Editorial</Link>}
      {FORMATS.map(([value, label]) => <Link key={value} href={`${basePath}/new?format=${value}`} style={{ color: "#266c87", border: "1px solid #cbdde4", padding: "7px 10px", borderRadius: 4 }}>{label}</Link>)}
    </div>
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "20px 0" }}>
      <label>Format <select value={format} onChange={event => { setLoading(true); setFormat(event.target.value); setPage(1); }}><option value="">Semua format</option>
        {FORMATS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Status <select value={status} onChange={event => { setLoading(true); setStatus(event.target.value); setPage(1); }}><option value="">Semua status</option>
        {STATUSES.map(([value, label]) => <option key={value} value={value}>{label} ({value})</option>)}</select></label>
      <label>Cari <input value={search} onChange={event => { setLoading(true); setSearch(event.target.value); setPage(1); }} placeholder="Judul publikasi" /></label>
    </div>
    <p style={{ color: "#657e86", marginBottom: 14, fontSize: 13 }}>Draf dan naskah dalam reviu dapat dihapus sesuai hak akses. Untuk publikasi terbit, hanya revisi draf yang dapat dibuang.</p>
    {notice && <p role="status" style={{ color: "#3f6f6a" }}>{notice}</p>}
    {error && <p role="alert" style={{ color: "#bd3030" }}>{error}</p>}
    {loading ? <p role="status">Memuat publikasi…</p> : items.length ? <div style={{ overflowX: "auto" }}><table style={{ width: "100%", borderCollapse: "collapse", minWidth: 600 }}>
      <thead><tr><th align="left">Judul</th><th align="left">Format</th><th align="left">Status</th><th align="left">Kode</th><th align="left" style={ACTION_COLUMN}>Aksi</th></tr></thead>
      <tbody>{items.map(item => { const action = draftActionFor(item, user); return <tr key={item.id} style={{ borderTop: "1px solid #dce6e8" }}>
        <td style={{ padding: "13px 8px" }}>{item.title}{item.author?.name && <small style={{ display: "block", color: "#657e86" }}>{item.author.name}</small>}</td>
        <td>{FORMATS.find(([value]) => value === item.format)?.[1] || item.format || item.type}</td>
        <td>{STATUSES.find(([value]) => value === item.status)?.[1] || item.status}<small style={{ display: "block", color: "#657e86" }}>{item.status}</small>{item.draftData && <small style={{ display: "block" }}>Draf revisi tersimpan</small>}</td>
        <td><code>{item.publicationCode}</code></td>
        <td style={ACTION_COLUMN}><div style={{ display: "flex", gap: 9, flexWrap: "wrap", alignItems: "center" }}><Link href={`${basePath}/${item.id}`}>Edit</Link>{item.status === "PUBLISHED" && <Link href={`/P/${item.publicationCode}`}>Lihat</Link>}
          {action && <button type="button" disabled={!!deleting} onClick={() => removeDraft(item, action)} aria-label={`${draftLabel(action)} ${item.title}`} style={{ color: "#bd3030", border: "1px solid #ebcaca", background: "#fff", borderRadius: 5, padding: "5px 9px", cursor: deleting ? "wait" : "pointer" }}>{deleting === item.id ? "Memproses…" : draftLabel(action)}</button>}
        </div></td>
      </tr>; })}</tbody></table></div> : !error && <p>Belum ada publikasi yang sesuai filter.</p>}
    <div style={{ display: "flex", gap: 12, marginTop: 20 }}><button disabled={page <= 1} onClick={() => { setLoading(true); setPage(page - 1); }}>Sebelumnya</button>
      <span>Halaman {page} dari {pages}</span><button disabled={page >= pages} onClick={() => { setLoading(true); setPage(page + 1); }}>Berikutnya</button></div>
    {user?.role === "PUBLIKASI_WRITER" && <p style={{ color: "#657e86" }}>Penulis hanya melihat publikasi miliknya.</p>}
  </div>;
}
