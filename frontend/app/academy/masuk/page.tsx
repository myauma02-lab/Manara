import Link from 'next/link';
import { academyConfigured, safeAcademyPath } from '../../../lib/server/academy';
import AcademySignIn from './AcademySignIn';
import styles from '../academy.module.css';
export const dynamic='force-dynamic';
export default async function AcademyMasuk({searchParams}:{searchParams:Promise<{purpose?:string;returnTo?:string;error?:string}>}){
  const p=await searchParams;const purpose=p.purpose==='CMS'?'CMS':'LEARN';
  const messages={account:'Email ini sudah memiliki akun Manara. Gunakan akun staf atau hubungi tim kami.',closed:'Pendaftaran peserta baru belum dibuka.',oauth:'Login Google tidak berhasil. Silakan coba kembali.'};
  const error=typeof p.error==='string'&&Object.prototype.hasOwnProperty.call(messages,p.error)?messages[p.error]:'';
  return <section className={`${styles.card} ${styles.login}`}><p className={styles.eyebrow}>{purpose==='CMS'?'Workspace editorial':'Ruang belajar'}</p><h1 className={styles.title}>{purpose==='CMS'?'Masuk Admin Course':'Lanjutkan belajar.'}</h1><p className={styles.body}>Masuk dengan akun Manara Academy atau akun staf yang sudah berwenang.</p><AcademySignIn purpose={purpose} returnTo={safeAcademyPath(p.returnTo,purpose)} enabled={academyConfigured()} initialError={error}/><div className={styles.row}><Link href={purpose==='CMS'?'/academy/masuk':'/academy/masuk?purpose=CMS'} className={styles.secondary}>{purpose==='CMS'?'Masuk sebagai peserta':'Masuk sebagai Admin Course'}</Link></div></section>;
}
