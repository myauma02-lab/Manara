import Link from 'next/link';
import styles from './academy.module.css';
export default function AcademyNotFound(){return <section className={styles.card}><p className={styles.eyebrow}>Manara Academy</p><h1 className={styles.title}>Materi tidak tersedia.</h1><p className={styles.body}>Kursus atau pelajaran mungkin belum diterbitkan, telah ditutup, atau tidak termasuk ruang akses Anda.</p><Link className={styles.button} href="/academy">Kembali ke katalog →</Link></section>;}
