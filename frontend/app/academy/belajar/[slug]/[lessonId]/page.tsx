import { cookies } from 'next/headers';
import { redirect,notFound } from 'next/navigation';
import Link from 'next/link';
import { ACADEMY_COOKIE,academyBackend,academyPageMember } from '../../../../../lib/server/academy';
import { playerDto,publicCourseDto } from '../../../../../lib/academy/contracts';
import LessonPlayer from './LessonPlayer';
import styles from '../../../academy.module.css';
export const dynamic='force-dynamic';
export default async function LessonPage({params}:{params:Promise<{slug:string;lessonId:string}>}){
  const {slug,lessonId}=await params;if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)||slug.length>96||!/^[A-Za-z0-9_-]{1,128}$/.test(lessonId))notFound();
  const token=(await cookies()).get(ACADEMY_COOKIE)?.value;const session=await academyPageMember(token,'LEARN');
  if(session.status===401||session.status===403)redirect(`/academy/masuk?${new URLSearchParams({returnTo:`/academy/belajar/${slug}/${lessonId}`})}`);
  if(!session.member)return <p className={styles.error} role="alert">Sesi pembelajaran sementara tidak tersedia.</p>;
  const detail=await academyBackend(`/courses/${slug}`);if(detail.status===404)notFound();if(!detail.success)return <p className={styles.error}>Kursus tidak tersedia.</p>;
  const course=publicCourseDto(detail.data),result=await academyBackend(`/learn/${course.id}/lessons/${lessonId}`,{session:token});
  if(result.status===404&&result.code==='ENROLLMENT_NOT_FOUND')return <section className={styles.card}><h1 className={styles.heading}>Mulai kursus terlebih dahulu.</h1><p className={styles.body}>Materi hanya tersedia setelah Anda memilih Mulai pada halaman kursus.</p><Link className={styles.button} href={`/academy/kursus/${slug}`}>Buka halaman kursus</Link></section>;
  if(result.status===404||result.status===403)notFound();if(!result.success)return <p className={styles.error} role="alert">Materi tidak dapat dimuat. Silakan coba lagi.</p>;
  return <LessonPlayer key={`${course.id}:${lessonId}:${result.data.revisionId}`} initial={playerDto(result.data)}/>;
}
