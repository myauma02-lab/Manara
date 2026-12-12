import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { academyBackend, academyPageMember, ACADEMY_COOKIE } from '../../../lib/server/academy';
import { cmsRowDto } from '../../../lib/academy/contracts';
import AccessPanel from './AccessPanel';
import CmsCourseList from './CmsCourseList';
import CmsNavigation from './CmsNavigation';
import styles from '../academy.module.css';

export const dynamic = 'force-dynamic';

export default async function AcademyCms() {
  const token = (await cookies()).get(ACADEMY_COOKIE)?.value;
  const { status, member } = await academyPageMember(token, 'CMS');
  if (status === 401 || status === 403) redirect('/academy/masuk?purpose=CMS&returnTo=%2Facademy%2Fcms');
  if (!member) return <div className={styles.card} role="alert">Workspace Academy sementara tidak tersedia.</div>;

  const [access, list] = await Promise.all([
    academyBackend('/cms/access', { session: token }),
    academyBackend('/cms/courses', { session: token }),
  ]);
  if (access.status === 401 || access.status === 403) redirect('/academy/masuk?purpose=CMS');
  if (!access.success || !list.success) return <div className={styles.card} role="alert">Daftar kursus tidak dapat dimuat.</div>;

  return (
    <div className={styles.cmsShell}>
      <CmsNavigation name={member.name} canManageSeries={access.data.canPublish === true} current="courses" />
      <section className={styles.workspace}>
        <header className={styles.workspaceHeader}>
          <div><h1>Kelola kursus Academy</h1><p className={styles.small}>Susun materi, tinjau revisi, dan terbitkan kelas.</p></div>
        </header>
        <CmsCourseList rows={Array.isArray(list.data) ? list.data.map(cmsRowDto) : []} />
        {['SUPERADMIN', 'SEKJEN'].includes(member.role) && <AccessPanel />}
      </section>
    </div>
  );
}
