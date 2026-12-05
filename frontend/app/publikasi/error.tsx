"use client";

import Link from "next/link";
import Navbar from "@/components/layout/Navbar";
import Footer from "@/components/layout/Footer";

export default function PublicationError() {
  return <main>
    <Navbar />
    <section style={{ minHeight: "70vh", padding: "clamp(120px, 14vw, 180px) 24px 72px", textAlign: "center", color: "#173642" }} aria-labelledby="publication-error-heading">
      <p style={{ color: "#266c87", fontWeight: 600 }}>Publikasi Manara</p>
      <h1 id="publication-error-heading" style={{ fontFamily: "var(--font-display)", fontSize: "clamp(30px, 5vw, 52px)", margin: "16px 0" }}>Publikasi belum dapat dimuat.</h1>
      <p role="alert" style={{ maxWidth: 560, margin: "0 auto 28px", lineHeight: 1.7 }}>
        Layanan publikasi sedang mengalami gangguan. Silakan coba kembali beberapa saat lagi.
      </p>
      <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", alignItems: "center", gap: 20 }}>
        <button type="button" onClick={() => window.location.reload()} style={{ padding: "12px 22px", color: "white", background: "#266c87", border: 0, borderRadius: 8, fontWeight: 600, cursor: "pointer" }}>Coba lagi</button>
        <Link href="/" style={{ color: "#266c87" }}>Kembali ke beranda</Link>
      </div>
    </section>
    <Footer />
  </main>;
}
