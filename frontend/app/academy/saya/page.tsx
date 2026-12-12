import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ACADEMY_COOKIE, academyPageMember, academyBackend } from '../../../lib/server/academy';
import { enrollmentDto, type Enrollment } from '../../../lib/academy/contracts';
import AcademyLogout from '../AcademyLogout';
import { CourseArt, ProgressBar } from '../CourseElements';
import styles from '../academy.module.css';

export const dynamic = 'force-dynamic';

function courseHref(item: Enrollment) {
  return item.progress?.resumeLessonId
    ? '/academy/belajar/' + item.slug + '/' + item.progress.resumeLessonId
    : '/academy/kursus/' + item.slug;
}

function EnrolledCourse({ item }: { item: Enrollment }) {
  return (
    <article className={styles.courseCard}>
      {item.available && item.title && item.progress ? (
        <>
          <CourseArt title={item.title} coverMediaId={item.coverMediaId} coverAlt={item.coverAlt} />
          <div className={styles.courseBody}>
            <h3>{item.title}</h3>
            <ProgressBar progress={item.progress} label={'Progres ' + item.title} />
            <Link className={item.progress.finished ? styles.secondary : styles.button} href={courseHref(item)}>
              {item.progress.finished ? 'Tinjau materi' : 'Lanjutkan belajar →'}
            </Link>
          </div>
        </>
      ) : (
        <div className={styles.courseBody}>
          <h3>Kursus sementara tidak tersedia</h3>
          <p>Riwayat {item.historicalCompletedCount} pelajaran tersimpan.</p>
        </div>
      )}
    </article>
  );
}

export default async function AcademySaya() {
  const token = (await cookies()).get(ACADEMY_COOKIE)?.value;
  const { status, member } = await academyPageMember(token, 'LEARN');
  if (status === 401 || status === 403) redirect('/academy/masuk?returnTo=%2Facademy%2Fsaya');
  if (!member) return <p role="alert" className={styles.error}>Ruang belajar sementara tidak tersedia.</p>;
  const result = await academyBackend('/me/courses', { session: token });
  if (!result.success) return <p role="alert" className={styles.error}>Riwayat belajar tidak dapat dimuat.</p>;

  const entries: Enrollment[] = Array.isArray(result.data) ? result.data.map(enrollmentDto) : [];
  const active = entries.filter(item => item.available && item.progress && !item.progress.finished);
  const finished = entries.filter(item => item.available && item.progress?.finished);
  const inactive = entries.filter(item => !item.available);
  const next = active.find(item => item.progress?.resumeLessonId);
  const lessons = entries.reduce((total, item) => total + (item.progress?.completed ?? 0), 0);

  return (
    <div className={styles.cmsShell}>
      <aside className={styles.sidebar}>
        <strong>Ruang belajar</strong>
        <nav className={styles.workspaceNav} aria-label="Navigasi ruang belajar">
          <Link href="/academy/saya" aria-current="page">Belajar Saya</Link>
          <Link href="/academy#katalog">Jelajahi kursus ↗</Link>
          <Link href="/academy#seri">Seri pembelajaran ↗</Link>
        </nav>
        <AcademyLogout />
      </aside>
      <section className={styles.workspace}>
        <div className={styles.learnerDashboard}>
          <div className={styles.learnerMain}>
            <header className={styles.dashboardHero}>
              <h1>Halo, {member.name}.</h1>
              <p>{next ? next.title : 'Pilih kursus dan mulai belajar sesuai ritme Anda.'}</p>
              {next
                ? <Link className={styles.secondary} href={courseHref(next)}>Lanjutkan belajar →</Link>
                : <Link className={styles.secondary} href="/academy#katalog">Jelajahi kursus →</Link>}
            </header>
            {[
              { label: 'Sedang dipelajari', items: active },
              { label: 'Kursus selesai', items: finished },
              { label: 'Riwayat kursus nonaktif', items: inactive },
            ].map(group => group.items.length > 0 && (
              <section key={group.label} aria-label={group.label}>
                <div className={styles.sectionHead}><h2>{group.label}</h2></div>
                <div className={styles.courseGrid}>{group.items.map(item => <EnrolledCourse key={item.id} item={item} />)}</div>
              </section>
            ))}
            {!entries.length && <p className={styles.empty}>Kursus yang Anda ikuti akan muncul di sini.</p>}
          </div>
          <aside className={styles.panel} aria-labelledby="dashboard-summary">
            <h2 id="dashboard-summary">Ringkasan belajar</h2>
            <dl className={styles.versionList}>
              <div><dt>Kursus diikuti</dt><dd>{entries.length}</dd></div>
              <div><dt>Sedang dipelajari</dt><dd>{active.length}</dd></div>
              <div><dt>Kursus aktif selesai</dt><dd>{finished.length}</dd></div>
              <div><dt>Pelajaran wajib di kursus aktif selesai</dt><dd>{lessons}</dd></div>
            </dl>
            <a className={styles.secondary} href="/api/academy/me/export">Unduh data belajar</a>
          </aside>
        </div>
      </section>
    </div>
  );
}
