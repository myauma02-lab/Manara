import Link from 'next/link';
import type { Progress } from '../../lib/academy/contracts';
import type { SeriesMembership, SeriesMetadata } from '../../lib/academy/series';
import { CourseArt, ProgressBar } from './CourseElements';
import styles from './academy.module.css';

export default function SeriesPresentation({ metadata, members, progress }: {
  metadata: SeriesMetadata;
  members: SeriesMembership[];
  progress?: Map<string, Progress>;
}) {
  const count = members.filter(member => member.course).length;
  const minutes = members.reduce((total, member) => total + (member.course?.estimatedMinutes ?? 0), 0);
  return (
    <>
      <header className={styles.seriesHero}>
        <div>
          <p className={styles.seriesEyebrow}>Seri pembelajaran</p>
          <h1>{metadata.title}</h1>
          <p>{metadata.summary}</p>
        </div>
        <div className={styles.seriesFacts}>
          <strong>{count} kursus</strong>
          <span>{minutes} menit estimasi</span>
        </div>
      </header>
      {metadata.objectives.length > 0 && (
        <section className={styles.seriesObjectives} aria-labelledby="series-objectives">
          <h2 id="series-objectives">Tujuan pembelajaran</h2>
          <ul className={styles.objectiveList}>{metadata.objectives.map((goal, index) => <li key={index}>{goal}</li>)}</ul>
        </section>
      )}
      <section aria-labelledby="series-courses">
        <div className={styles.sectionHead}><div><h2 id="series-courses">Susunan kursus</h2><p className={styles.small}>Mulai dari kursus mana pun, termasuk kursus sintesis.</p></div></div>
        {members.length ? (
          <ol className={styles.seriesCourseList}>
            {members.map(({ courseId, title, course, isSynthesis }) => {
              const current = progress?.get(courseId);
              return (
                <li key={courseId} className={styles.seriesCourse}>
                  {course && <div className={styles.seriesCourseArt}><CourseArt title={title} coverMediaId={course.coverMediaId} coverAlt={course.coverAlt} /></div>}
                  <div className={styles.seriesCourseCopy}>
                    <div className={styles.metaLine}>{isSynthesis && <span className={styles.seriesActive}>Kursus sintesis</span>}{course && <span>{course.estimatedMinutes} menit · {course.lessonCount} pelajaran</span>}</div>
                    <h3>{course ? <Link href={'/academy/kursus/' + course.slug}>{title}</Link> : title}</h3>
                    {course ? <p>{course.summary}</p> : <p className={styles.small}>Kursus sedang nonaktif.</p>}
                    {current && <ProgressBar progress={current} label={'Progres ' + title} />}
                  </div>
                  {course && (
                    <Link className={styles.secondary} aria-label={'Buka kursus ' + title} href={'/academy/kursus/' + course.slug}>
                      Buka kursus →
                    </Link>
                  )}
                </li>
              );
            })}
          </ol>
        ) : <div className={styles.empty}>Belum ada kursus aktif dalam seri ini.</div>}
      </section>
    </>
  );
}
