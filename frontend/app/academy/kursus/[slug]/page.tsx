import Link from 'next/link';
import { notFound } from 'next/navigation';
import { academyBackend } from '../../../../lib/server/academy';
import { publicCourseDto } from '../../../../lib/academy/contracts';
import { CourseArt, Outline } from '../../CourseElements';
import StartCourse from './StartCourse';
import styles from '../../academy.module.css';

export const dynamic = 'force-dynamic';

export default async function CourseDetail({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 96) notFound();
  const result = await academyBackend('/courses/' + slug);
  if (result.status === 404) notFound();
  if (!result.success) return <p className={styles.error} role="alert">Informasi kursus sementara tidak tersedia.</p>;
  const course = publicCourseDto(result.data);
  const primarySeries = course.series[0];

  return (
    <>
      <nav className={styles.breadcrumb} aria-label="Jejak navigasi">
        <Link href="/academy">Academy</Link><span aria-hidden="true">›</span>
        {primarySeries && <><Link href={'/academy/seri/' + primarySeries.slug}>{primarySeries.title}</Link><span aria-hidden="true">›</span></>}
        <span aria-current="page">Kursus</span>
      </nav>
      <article className={styles.courseDetailGrid}>
        <header className={styles.courseIntro}>
          <div className={styles.metaLine}>
            {course.series.some(series => series.isSynthesis) && <span className={styles.seriesActive}>Kursus sintesis</span>}
            <span>{course.estimatedMinutes} menit · {course.lessonCount} pelajaran · Belajar mandiri</span>
          </div>
          <h1 className={styles.detailTitle}>{course.title}</h1>
          <p className={styles.body}>{course.summary}</p>
          <StartCourse courseId={course.id} slug={course.slug} />
        </header>
        <section className={styles.courseOverview} aria-labelledby="course-objectives">
          <CourseArt title={course.title} coverMediaId={course.coverMediaId} coverAlt={course.coverAlt} />
          {course.coverCredit && <p className={styles.tiny}>Kredit foto · {course.coverCredit}</p>}
          <h2 id="course-objectives">Tujuan pembelajaran</h2>
          <ul className={styles.objectiveList}>{course.objectives.map((goal, index) => <li key={index}>{goal}</li>)}</ul>
          {course.series.length > 0 && (
            <div className={styles.relatedSeries}>
              <h2>Bagian dari seri</h2>
              <ul>{course.series.map(series => (
                <li key={series.slug}><Link href={'/academy/seri/' + series.slug}>{series.title}</Link>{series.isSynthesis && ' · Sintesis'}</li>
              ))}</ul>
            </div>
          )}
        </section>
        <aside className={styles.courseSyllabus} aria-labelledby="course-syllabus">
          <h2 id="course-syllabus">Susunan materi</h2>
          <Outline modules={course.modules} />
        </aside>
      </article>
    </>
  );
}
