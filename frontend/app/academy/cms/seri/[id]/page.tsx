import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { academyBackend, academyPageMember, ACADEMY_COOKIE } from '../../../../../lib/server/academy';
import { seriesWorkspaceDto } from '../../../../../lib/academy/series';
import CmsNavigation from '../../CmsNavigation';
import SeriesBuilder from './SeriesBuilder';
import styles from '../../../academy.module.css';

export const dynamic = 'force-dynamic';

export default async function SeriesBuilderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) notFound();
  const token = (await cookies()).get(ACADEMY_COOKIE)?.value;
  const { status, member } = await academyPageMember(token, 'CMS');
  if (status === 401 || status === 403) {
    redirect('/academy/masuk?' + new URLSearchParams({ purpose: 'CMS', returnTo: '/academy/cms/seri/' + id }));
  }
  if (!member) return <p className={styles.error} role="alert">Workspace Academy sementara tidak tersedia.</p>;
  const response = await academyBackend('/cms/series/' + id + '/draft', { session: token });
  if (response.status === 404) notFound();
  const allowed = response.success;
  return (
    <div className={styles.cmsShell}>
      <CmsNavigation name={member.name} canManageSeries={allowed} current="series" />
      <section className={styles.workspace}>
        <nav className={styles.breadcrumb} aria-label="Jejak navigasi"><Link href="/academy/cms/seri">Kelola seri</Link><span aria-hidden="true">›</span><span>Series Builder</span></nav>
        {allowed ? <SeriesBuilder initial={seriesWorkspaceDto(response.data)} /> : (
          <p className={styles.error} role="alert">{response.status === 403 ? 'Izin Editor Academy diperlukan untuk mengelola seri.' : 'Seri sementara tidak dapat dimuat.'}</p>
        )}
      </section>
    </div>
  );
}
