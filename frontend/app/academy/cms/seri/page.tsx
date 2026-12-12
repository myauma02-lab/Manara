import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { academyBackend, academyPageMember, ACADEMY_COOKIE } from '../../../../lib/server/academy';
import { seriesRowDto } from '../../../../lib/academy/series';
import CmsNavigation from '../CmsNavigation';
import SeriesList from './SeriesList';
import styles from '../../academy.module.css';

export const dynamic = 'force-dynamic';

export default async function AcademySeriesCms() {
  const token = (await cookies()).get(ACADEMY_COOKIE)?.value;
  const { status, member } = await academyPageMember(token, 'CMS');
  if (status === 401 || status === 403) redirect('/academy/masuk?purpose=CMS&returnTo=%2Facademy%2Fcms%2Fseri');
  if (!member) return <p className={styles.error} role="alert">Workspace Academy sementara tidak tersedia.</p>;
  const response = await academyBackend('/cms/series', { session: token });
  return (
    <div className={styles.cmsShell}>
      <CmsNavigation name={member.name} canManageSeries={response.status !== 403 && member.role !== 'PUBLIKASI_WRITER'} current="series" />
      <section className={styles.workspace}>
        <header className={styles.workspaceHeader}><div><h1>Kelola seri Academy</h1></div></header>
        {response.success
          ? <SeriesList rows={response.data.map(seriesRowDto)} />
          : <p className={styles.error} role="alert">{response.status === 403 ? 'Izin Editor Academy diperlukan untuk mengelola seri.' : 'Daftar seri sementara tidak tersedia.'}</p>}
      </section>
    </div>
  );
}
