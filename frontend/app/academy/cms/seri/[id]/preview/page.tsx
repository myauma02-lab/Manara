import Link from 'next/link';
import { cookies } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { academyBackend, academyPageMember, ACADEMY_COOKIE } from '../../../../../../lib/server/academy';
import { seriesPreviewDto } from '../../../../../../lib/academy/series';
import SeriesPresentation from '../../../../SeriesPresentation';
import styles from '../../../../academy.module.css';

export const dynamic = 'force-dynamic';

export default async function SeriesPreviewPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ draftRevisionId?: string; editVersion?: string }>;
}) {
  const { id } = await params;
  const { draftRevisionId, editVersion } = await searchParams;
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(id) || typeof draftRevisionId !== 'string'
    || !/^[A-Za-z0-9_-]{1,128}$/.test(draftRevisionId) || typeof editVersion !== 'string' || !/^[1-9]\d{0,9}$/.test(editVersion)) notFound();
  const token = (await cookies()).get(ACADEMY_COOKIE)?.value;
  const member = await academyPageMember(token, 'CMS');
  if (member.status === 401 || member.status === 403) {
    redirect('/academy/masuk?' + new URLSearchParams({ purpose: 'CMS', returnTo: '/academy/cms/seri/' + id }));
  }
  if (!member.member) return <p role="alert" className={styles.error}>Sesi editor sementara tidak tersedia.</p>;
  const result = await academyBackend('/cms/series/' + id + '/preview', {
    session: token, query: '?' + new URLSearchParams({ draftRevisionId, editVersion }),
  });
  if (result.status === 404 || result.status === 403) notFound();
  return (
    <>
      <nav className={styles.breadcrumb} aria-label="Jejak navigasi"><Link href={'/academy/cms/seri/' + id}>← Kembali ke Series Builder</Link></nav>
      {result.success ? (() => {
        const preview = seriesPreviewDto(result.data);
        return (
          <>
            <div className={styles.previewBanner}>PRATINJAU DRAF SERI v{preview.version}</div>
            <SeriesPresentation metadata={preview} members={preview.courses} />
          </>
        );
      })() : <p className={styles.error} role="alert">Pratinjau ini sudah berubah atau sementara tidak tersedia. Buka kembali draf aktif.</p>}
    </>
  );
}
