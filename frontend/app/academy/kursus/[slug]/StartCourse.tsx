'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import styles from '../../academy.module.css';
export default function StartCourse({courseId,slug}:{courseId:string;slug:string}){
  const router=useRouter(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function start(){if(busy)return;setBusy(true);setError('');try{const response=await fetch(`/api/academy/courses/${courseId}/enroll`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}',cache:'no-store'});if(response.status===401||response.status===403){router.push(`/academy/masuk?${new URLSearchParams({returnTo:`/academy/kursus/${slug}`})}`);return;}const result=await response.json();if(!response.ok||!result.success||!result.data?.resumeLessonId)throw Error(result.message||'Kursus belum dapat dimulai.');router.push(`/academy/belajar/${slug}/${result.data.resumeLessonId}`);}catch(e){setError(e instanceof Error?e.message:'Tidak dapat memulai kursus.');setBusy(false);}}
  return <div className={styles.actionStack}><button className={styles.button} onClick={start} disabled={busy}>{busy?'Memuat kursus…':'Mulai / Lanjutkan belajar →'}</button>{error&&<p className={styles.error} role="alert">{error}</p>}<p className={styles.small}>Masuk diperlukan untuk membaca materi dan menyimpan progres. Tidak ada pendaftaran otomatis.</p></div>;
}
