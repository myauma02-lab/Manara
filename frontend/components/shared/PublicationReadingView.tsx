import Link from "next/link";
import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";
import PublicationIdentity from "@/components/shared/PublicationIdentity";
import PublicationDownloadLink from "@/components/shared/PublicationDownloadLink";
import { serverPublicationsApi } from "@/lib/server-api";
import { sanitizeRichText } from "@/lib/sanitizeHtml";
import styles from "./PublicationReadingView.module.css";

type Kind = "artikel" | "paper" | "journal";
type Version = { id: string; number: number; versionDate: string; coverImage?: string; pdfUrl?: string; changeSummary?: string; isCurrent: boolean };
const LABELS: Record<string, string> = { EDITORIAL_NOTE: "Editorial Note", RESEARCH_PAPER: "Research Paper", PERSPECTIVE: "Perspective", POLICY_BRIEF: "Policy Brief", WORKING_PAPER: "Working Paper", JOURNAL: "Manara Journal" };
const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.manarainstitute.id").replace(/\/$/, "");

// Metadata and page rendering use the same lookup in a request. Only a
// confirmed missing publication (or the wrong detail route) is a 404.
const getPublication = cache(async (slug: string, kind: Kind) => {
  const pub = await serverPublicationsApi.detail(slug);
  if (!pub || (kind === "artikel" && pub.type !== "ARTICLE") || (kind === "paper" && pub.type !== "PAPER") || (kind === "journal" && pub.type !== "JOURNAL")) notFound();
  return pub;
});

function formatOf(pub: any): string {
  if (pub.format) return pub.format;
  if (pub.type === "ARTICLE") return "PERSPECTIVE";
  if (pub.paperSubtype === "POLICY_BRIEF") return "POLICY_BRIEF";
  if (pub.paperSubtype === "WORKING_PAPER") return "WORKING_PAPER";
  return pub.type === "JOURNAL" ? "JOURNAL" : "RESEARCH_PAPER";
}

export async function publicationMetadata(slug: string, kind: Kind): Promise<Metadata> {
  const pub = await getPublication(slug, kind);
  const canonical = `${SITE_URL}/publikasi/${kind}/${encodeURIComponent(slug)}`;
  return { title: pub?.title ? `${pub.title} | Manara` : "Publikasi Manara", description: pub?.excerpt || pub?.abstract || "Publikasi Manara Institute", alternates: { canonical }, other: pub?.publicationCode ? { publicationCode: pub.publicationCode } : undefined };
}

export default async function PublicationReadingView({ slug, kind }: { slug: string; kind: Kind }) {
  const pub = await getPublication(slug, kind);
  const canonicalPath = `/publikasi/${kind}/${encodeURIComponent(slug)}`;

  const format = formatOf(pub);
  const versions = (pub.versions || []) as Version[];
  const latest = versions.find(version => version.isCurrent) || versions[0];
  const authors = pub.authors?.length ? pub.authors.join(", ") : pub.author?.name;
  const cover = format === "WORKING_PAPER" ? latest?.coverImage || pub.coverImage : pub.coverImage;
  const pdf = format === "WORKING_PAPER" ? latest?.pdfUrl || pub.pdfUrl : pub.pdfUrl;
  const date = pub.publishedAt ? new Date(pub.publishedAt).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" }) : "";
  const html = pub.content ? sanitizeRichText(pub.content) : "";
  const recommendations = Array.isArray(pub.recommendations) ? pub.recommendations as { action: string; actor: string }[] : [];
  const attachments = Array.isArray(pub.attachments) ? pub.attachments as string[] : [];
  const summary = format === "PERSPECTIVE" ? pub.excerpt
    : format === "RESEARCH_PAPER" ? pub.abstract
      : format === "WORKING_PAPER" ? pub.abstract
        : format === "POLICY_BRIEF" ? pub.executiveSummary
          : pub.excerpt;
  const authorAvatar = pub.author?.avatar && (!pub.authors?.length || pub.authors.includes(pub.author.name)) ? pub.author.avatar : undefined;

  return <main><Navbar /><article className={styles.container}>
    <nav className={styles.breadcrumb} aria-label="Breadcrumb"><Link href="/publikasi">Publikasi</Link><span aria-hidden="true">/</span><span>{LABELS[format] || "Publikasi"}</span></nav>

    <header className={styles.header}>
      <p className={styles.eyebrow}>{LABELS[format] || "Publikasi"}</p>
      <h1>{pub.title}</h1>

      <div className={styles.authorBlock}>
        {authorAvatar && <img className={styles.avatar} src={authorAvatar} alt="" width="52" height="52" />}
        <div className={styles.authorDetails}>
          <p className={styles.authorName}>{format === "EDITORIAL_NOTE" ? pub.attribution || "Redaksi Manara Institute" : authors || "Manara Institute"}</p>
          {format === "PERSPECTIVE" && pub.authorAffiliation && <p className={styles.authorAffiliation}>{pub.authorAffiliation}</p>}
          {date && <p className={styles.date}>{date}</p>}
        </div>
      </div>

      {(pub.department || pub.topics?.length > 0) && <div className={styles.taxonomy}>
        {pub.department && <span className={styles.department}>{pub.department}</span>}
        {pub.topics?.map((topic: string) => <span className={styles.topic} key={topic}>{topic}</span>)}
      </div>}
      <div className={styles.identity}><PublicationIdentity code={pub.publicationCode} canonicalPath={canonicalPath} /></div>
    </header>

    {format === "WORKING_PAPER" && <p className={styles.version}>Versi {latest?.number || 1}{latest?.versionDate ? ` · ${new Date(latest.versionDate).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" })}` : ""}</p>}

    {cover && <figure className={`${styles.coverFrame} ${format === "PERSPECTIVE" ? styles.wideCover : styles.documentCover}`}>
      <img className={styles.cover} src={cover} alt={`Sampul ${pub.title}`} />
      {format === "PERSPECTIVE" && pub.imageCredit && <figcaption className={styles.imageCredit}>{pub.imageCredit}</figcaption>}
    </figure>}

    {summary && <section className={styles.summary} aria-label={format === "PERSPECTIVE" ? "Ringkasan" : "Ringkasan publikasi"}>
      <p className={styles.summaryLabel}>{format === "PERSPECTIVE" ? "Ringkasan" : format === "RESEARCH_PAPER" ? "Abstrak" : format === "POLICY_BRIEF" ? "Ringkasan eksekutif" : "Tentang publikasi"}</p>
      <p className={styles.summaryText}>{summary}</p>
    </section>}

    {pdf && <div className={styles.downloadPanel}>
      <div><strong>{format === "PERSPECTIVE" ? "Naskah lengkap" : "Dokumen publikasi"}</strong><span>Unduh versi PDF untuk membaca atau menyimpan publikasi ini.</span></div>
      <PublicationDownloadLink slug={pub.slug} href={pdf} style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", minHeight: 48, background: "#266c87", color: "white", padding: "0 22px", textDecoration: "none", borderRadius: 999, fontWeight: 700 }}>
        {format === "PERSPECTIVE" ? "Unduh Perspective" : format === "POLICY_BRIEF" ? "Unduh brief" : format === "WORKING_PAPER" ? "Unduh versi terkini" : "Unduh PDF"}
      </PublicationDownloadLink>
    </div>}

    {html && <section className={styles.content}>
      <h2>{format === "RESEARCH_PAPER" ? "Naskah" : format === "EDITORIAL_NOTE" ? "Catatan redaksi" : "Isi publikasi"}</h2>
      <div className={styles.richText} dangerouslySetInnerHTML={{ __html: html }} />
    </section>}

    {format === "POLICY_BRIEF" && <div className={styles.sections}>
      {recommendations.length > 0 && <section className={styles.detailSection}><h2>Rekomendasi utama</h2><ol>{recommendations.map((item, index) => <li key={index}><strong>{item.action}</strong><span> · Pelaksana: {item.actor}</span></li>)}</ol></section>}
      {pub.policyProblem && <section className={styles.detailSection}><h2>Masalah kebijakan</h2><p>{pub.policyProblem}</p></section>}
      {pub.decisionMakers && <section className={styles.detailSection}><h2>Sasaran pengambil keputusan</h2><p>{pub.decisionMakers}</p></section>}
      {pub.evidence && <section className={styles.detailSection}><h2>Dasar bukti</h2><p>{pub.evidence}</p></section>}
      {pub.policyOptions && <section className={styles.detailSection}><h2>Opsi kebijakan</h2><p>{pub.policyOptions}</p></section>}
      {pub.implementationNotes && <section className={styles.detailSection}><h2>Catatan implementasi</h2><p>{pub.implementationNotes}</p></section>}
    </div>}

    {format === "EDITORIAL_NOTE" && pub.dataUrl && <p className={styles.related}><a href={pub.dataUrl}>Baca publikasi terkait</a></p>}
    {format === "WORKING_PAPER" && versions.length > 0 && <section className={styles.detailSection}><h2>Riwayat versi</h2><ol>{versions.map(version => <li key={version.id}>Versi {version.number} · {new Date(version.versionDate).toLocaleDateString("id-ID")}
      {version.changeSummary && <p>{version.changeSummary}</p>}{version.pdfUrl && <a href={version.pdfUrl} target="_blank" rel="noopener noreferrer">Unduh PDF versi {version.number}</a>}</li>)}</ol></section>}
    {format === "WORKING_PAPER" && pub.feedbackUrl && <p className={styles.related}><a href={pub.feedbackUrl}>Kirim masukan</a></p>}
    {format === "WORKING_PAPER" && pub.followUpResearchUrl && <p className={styles.related}><a href={pub.followUpResearchUrl}>Baca Research Paper lanjutan</a></p>}
    {format === "RESEARCH_PAPER" && <div className={styles.sections}>
      {pub.citations?.length > 0 && <section className={styles.detailSection}><h2>Sitasi</h2><ul>{pub.citations.map((item: string, index: number) => <li key={index}>{item}</li>)}</ul></section>}
      {pub.dataUrl && <p className={styles.related}><a href={pub.dataUrl}>Akses data penelitian</a></p>}
      {attachments.length > 0 && <section className={styles.detailSection}><h2>Lampiran</h2><ul>{attachments.map((url, index) => <li key={url}><a href={url}>Lampiran {index + 1}</a></li>)}</ul></section>}
    </div>}
    {format === "PERSPECTIVE" && pub.references?.length > 0 && <section className={styles.detailSection}><h2>Referensi</h2><ul>{pub.references.map((item: string, index: number) => <li key={index}>{item}</li>)}</ul></section>}
  </article><Footer /></main>;
}
