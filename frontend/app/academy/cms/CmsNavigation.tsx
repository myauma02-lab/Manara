import Link from 'next/link';
import AcademyLogout from '../AcademyLogout';
import styles from '../academy.module.css';

export default function CmsNavigation({ name, canManageSeries, current }: {
  name: string;
  canManageSeries: boolean;
  current: 'courses' | 'series';
}) {
  return (
    <aside className={styles.sidebar}>
      <strong>manara / CMS</strong>
      <nav className={styles.workspaceNav} aria-label="Navigasi CMS Academy">
        <Link href="/academy/cms" aria-current={current === 'courses' ? 'page' : undefined}>Kelola kursus</Link>
        {canManageSeries && <Link href="/academy/cms/seri" aria-current={current === 'series' ? 'page' : undefined}>Kelola seri</Link>}
        <Link href="/academy">Lihat Academy ↗</Link>
      </nav>
      <small>{name}<br />{canManageSeries ? 'Admin Course / Editor' : 'Penulis'}</small>
      <AcademyLogout />
    </aside>
  );
}
