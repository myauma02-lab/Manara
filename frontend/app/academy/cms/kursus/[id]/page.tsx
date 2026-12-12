import { cookies } from 'next/headers';
import { redirect,notFound } from 'next/navigation';
import { ACADEMY_COOKIE,academyBackend,academyPageMember } from '../../../../../lib/server/academy';
import { workspaceDto } from '../../../../../lib/academy/contracts';
import CourseBuilder from './CourseBuilder';
import styles from '../../../academy.module.css';
export const dynamic='force-dynamic';
export default async function BuilderPage({params}:{params:Promise<{id:string}>}){
  const {id}=await params;if(!/^[A-Za-z0-9_-]{1,128}$/.test(id))notFound();
  const token=(await cookies()).get(ACADEMY_COOKIE)?.value;const session=await academyPageMember(token,'CMS');
  if(session.status===401||session.status===403)redirect(`/academy/masuk?${new URLSearchParams({purpose:'CMS',returnTo:`/academy/cms/kursus/${id}`})}`);
  if(!session.member)return <p className={styles.error} role="alert">Workspace sementara tidak tersedia.</p>;
  const result=await academyBackend(`/cms/courses/${id}/draft`,{session:token});if(result.status===404||result.status===403)notFound();if(!result.success)return <p className={styles.error} role="alert">Kursus tidak dapat dimuat.</p>;
  return <CourseBuilder initial={workspaceDto(result.data)}/>;
}
