import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import { academyBackend, ACADEMY_COOKIE, opaqueToken } from '../../../../lib/server/academy';
import { enrollmentDto, type Progress } from '../../../../lib/academy/contracts';
import { seriesDetailDto } from '../../../../lib/academy/series';
import SeriesPresentation from '../../SeriesPresentation';
import styles from '../../academy.module.css';

export const dynamic = 'force-dynamic';

export default async function PublicSeriesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (slug.length > 96 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) notFound();
  const result = await academyBackend('/series/' + slug);
  if (result.status === 404) notFound();
  if (!result.success) return <p className={styles.error} role="alert">Informasi seri sementara tidak tersedia.</p>;

  const series = seriesDetailDto(result.data);
  const token = (await cookies()).get(ACADEMY_COOKIE)?.value;
  const progress = new Map<string, Progress>();
  if (opaqueToken(token)) {
    const enrollment = await academyBackend('/me/courses', { session: token });
    if (enrollment.success && Array.isArray(enrollment.data)) {
      for (const item of enrollment.data.map(enrollmentDto)) {
        if (item.available && item.progress) progress.set(item.courseId, item.progress);
      }
    }
  }
  const members = series.courses.map(course => ({
    course, courseId: course.id, title: course.title, isSynthesis: course.isSynthesis,
  }));
  return (
    <>
      <nav className={styles.breadcrumb} aria-label="Jejak navigasi"><Link href="/academy">Academy</Link><span aria-hidden="true">›</span><Link href="/academy#seri">Seri</Link><span aria-hidden="true">›</span><span aria-current="page">{series.title}</span></nav>
      <SeriesPresentation metadata={series} members={members} progress={progress} />
    </>
  );
}
