import Link from 'next/link';
import { cookies } from 'next/headers';
import { redirect,notFound } from 'next/navigation';
import { ACADEMY_COOKIE,academyBackend,academyPageMember } from '../../../../../lib/server/academy';
import { previewDto } from '../../../../../lib/academy/contracts';
import LessonBlocks from '../../../LessonBlocks';
import styles from '../../../academy.module.css';
export const dynamic='force-dynamic';
export default async function PreviewPage({params,searchParams}:{params:Promise<{id:string}>;searchParams:Promise<{revisionId?:string}>}){
  const {id}=await params;const {revisionId}=await searchParams;if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||typeof revisionId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(revisionId))notFound();
  const token=(await cookies()).get(ACADEMY_COOKIE)?.value;const session=await academyPageMember(token,'CMS');if(session.status===401||session.status===403)redirect(`/academy/masuk?${new URLSearchParams({purpose:'CMS',returnTo:`/academy/cms/kursus/${id}`})}`);
  if(!session.member)return <p className={styles.error} role="alert">Pratinjau tidak tersedia.</p>;
  const result=await academyBackend(`/cms/courses/${id}/preview`,{session:token,query:`?${new URLSearchParams({revisionId})}`});if(result.status===404||result.status===403)notFound();if(!result.success)return <p className={styles.error} role="alert">Pratinjau tidak tersedia. Buka kembali draf aktif.</p>;
  const preview=previewDto(result.data);return <><div className={styles.previewBanner}>PRATINJAU DRAF v{preview.version} · Materi ini belum diterbitkan dan tidak mencatat progres.</div><Link className={styles.secondary} href={`/academy/cms/kursus/${id}`}>← Kembali ke Course Builder</Link><section className={styles.card} style={{marginTop:16}}><h1 className={styles.detailTitle}>{preview.title}</h1><p className={styles.body}>{preview.summary}</p>{preview.coverMediaId&&<img className={styles.courseCover} src={'/api/academy/cms/courses/'+id+'/media/'+preview.coverMediaId+'/preview?'+new URLSearchParams({revisionId})} alt={preview.coverAlt||preview.title}/>}{preview.modules.map((m,mi)=><section key={m.id}><h2 className={styles.heading}>Modul {mi+1}: {m.title}</h2>{m.lessons.map(l=><article className={styles.blockPanel} key={l.id}><span className={styles.pill}>{l.estimatedMinutes} menit · {l.required?'Wajib':'Opsional'}</span><h3 className={styles.heading} style={{marginTop:12}}>{l.title}</h3><LessonBlocks lesson={l} courseId={id} revisionId={preview.revisionId} preview/></article>)}</section>)}</section></>;
}
