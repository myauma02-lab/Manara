import Link from 'next/link';
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { ACADEMY_COOKIE,academyBackend,academyConfigured,memberDto,opaqueToken } from '../../lib/server/academy';
import AcademyLogout from './AcademyLogout';
import styles from './academy.module.css';

// MA-01 workspace is not part of the public catalogue or sitemap yet.
export const metadata:Metadata={title:'Manara Academy',robots:{index:false,follow:false}};
export default async function AcademyLayout({children}:{children:React.ReactNode}){
  const token=(await cookies()).get(ACADEMY_COOKIE)?.value;
  const result=academyConfigured()&&opaqueToken(token)?await academyBackend('/me',{session:token}):null;
  const member=result?.success?memberDto(result.data):null;
  return (
    <div className={styles.shell}>
      <a href="#academy-content" className={styles.skipLink}>Lewati ke konten</a>
      <header className={styles.top}>
        <Link href="/academy" className={styles.brand} aria-label="Manara Academy, beranda">manara <span>/ academy</span></Link>
        <nav className={styles.nav} aria-label="Navigasi Academy">
          <Link href="/academy">Jelajahi</Link>
          {member?.purpose === 'CMS' ? <Link href="/academy/cms">Workspace CMS</Link> : <Link href="/academy/saya">Belajar Saya</Link>}
          {member ? (
            <>
              <span className={styles.navMember} title={member.name}>{member.name}</span>
              <AcademyLogout />
            </>
          ) : (
            <><Link href="/academy/cms">Admin Course</Link><Link href="/academy/masuk" className={styles.button + ' ' + styles.smallButton}>Masuk</Link></>
          )}
        </nav>
      </header>
      <main id="academy-content" tabIndex={-1} className={styles.main}>{children}</main>
    </div>
  );
}
