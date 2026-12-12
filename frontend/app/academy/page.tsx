import Link from 'next/link';
import { academyConfigured, academyBackend } from '../../lib/server/academy';
import { cardDto } from '../../lib/academy/contracts';
import { seriesCardDto, type SeriesCard } from '../../lib/academy/series';
import CatalogCourses from './CatalogCourses';
import styles from './academy.module.css';

export const dynamic = 'force-dynamic';

export default async function AcademyHome() {
  const enabled = academyConfigured();
  const [catalog, seriesResult] = enabled
    ? await Promise.all([academyBackend('/catalog'), academyBackend('/series')])
    : [null, null];
  const courses = catalog?.success && Array.isArray(catalog.data) ? catalog.data.map(cardDto) : [];
  const series: SeriesCard[] = seriesResult?.success && Array.isArray(seriesResult.data)
    ? seriesResult.data.map(seriesCardDto) : [];

  return (
    <>
      <section className={styles.hero} aria-labelledby="academy-hero-title">
        <div className={styles.heroCopy}>
          <h1 id="academy-hero-title">Pelajari gagasan.<br /><span>Pahami kebijakan.</span></h1>
          <p className={styles.body}>Kursus mandiri untuk memahami isu publik dan melatih cara berpikir kritis.</p>
          <div className={styles.row}>
            <a href="#katalog" className={styles.button}>Jelajahi kursus →</a>
            {series.length > 0 && <a href="#seri" className={styles.secondary}>Lihat seri</a>}
          </div>
        </div>
        <div className={styles.heroVisual}>
          <img src="/academy/hero-learning.webp" alt="Belajar mandiri dengan laptop dan bahan bacaan" width="1100" height="733" />
        </div>
      </section>
      {enabled && (
        <section id="seri" aria-labelledby="academy-series-heading">
          <div className={styles.sectionHead}><h2 id="academy-series-heading">Seri pembelajaran</h2></div>
          {!seriesResult?.success ? <p className={styles.error} role="alert">Daftar seri sementara tidak dapat dimuat.</p>
            : series.length ? (
              <div className={styles.seriesCardGrid}>
                {series.map(item => (
                  <article className={styles.seriesCard} key={item.id}>
                    <div className={styles.metaLine}><span className={styles.seriesActive}>{item.courseCount} kursus aktif</span></div>
                    <h3><Link href={'/academy/seri/' + item.slug}>{item.title}</Link></h3>
                    <p>{item.summary}</p>
                    <Link className={styles.secondary} aria-label={'Lihat susunan seri ' + item.title} href={'/academy/seri/' + item.slug}>Lihat susunan seri →</Link>
                  </article>
                ))}
              </div>
            ) : <p className={styles.empty}>Belum ada seri yang diterbitkan.</p>}
        </section>
      )}
      <section id="katalog" aria-labelledby="academy-catalog-heading">
        <div className={styles.sectionHead}><h2 id="academy-catalog-heading">Katalog kursus</h2></div>
        {!enabled ? <p className={styles.empty}>Academy belum diaktifkan di lingkungan ini.</p>
          : !catalog?.success ? <p className={styles.error} role="alert">Katalog sementara tidak dapat dimuat. Silakan coba lagi.</p>
          : courses.length ? <CatalogCourses courses={courses} />
          : <p className={styles.empty}>Belum ada kursus yang diterbitkan.</p>}
      </section>
    </>
  );
}
