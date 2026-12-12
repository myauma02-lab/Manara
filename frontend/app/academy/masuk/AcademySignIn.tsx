'use client';
import { useState } from 'react';
import { useAuthStore } from '../../../lib/store/authStore';
import styles from '../academy.module.css';

export default function AcademySignIn({purpose,returnTo,enabled,initialError}:{purpose:'LEARN'|'CMS';returnTo:string;enabled:boolean;initialError:string}){
  const [consent,setConsent]=useState(false),[pending,setPending]=useState(false),[error,setError]=useState(initialError);
  const token=useAuthStore(s=>s.token);
  async function start(staff:boolean){
    if(pending||!enabled)return;setPending(true);setError('');
    try{
      if(staff&&!token){window.location.assign('/portal');return;}
      const response=await fetch(staff?'/api/academy/session/staff':'/api/academy/auth/google/start',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json',...(staff?{Authorization:`Bearer ${token}`}:{})},body:JSON.stringify({purpose,returnTo,...(staff?{}:{consent})})});
      const result=await response.json();if(!response.ok||!result.success)throw Error(result.message||'Tidak dapat masuk.');
      const destination=staff?result.data.returnTo:result.data.authorizationUrl;
      window.location.assign(destination);
    }catch(e){setError(e instanceof Error?e.message:'Tidak dapat masuk.');setPending(false);}
  }
  return <div className={styles.form}>{error&&<p role="alert" className={styles.error}>{error}</p>}{!enabled?<div className={styles.notice}>Autentikasi Academy belum diaktifkan di lingkungan ini.</div>:<>
    <label className={styles.checkbox}><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>Saya setuju Manara menggunakan nama dan email terverifikasi dari Google untuk identitas belajar dan menyimpan progres Academy. Token akses Google tidak disimpan.</span></label>
    <button className={styles.button} disabled={!consent||pending} onClick={()=>start(false)}>{pending?'Memproses…':'Lanjutkan dengan Google'}</button>
    <hr className={styles.rule}/><button className={styles.secondary} disabled={pending} onClick={()=>start(true)}>Gunakan akun staf Manara</button>
  </>}<p className={styles.small}>Admin Course hanya dapat diberikan oleh pimpinan Manara. Pendaftaran Google biasa tidak memberikan izin CMS.</p></div>;
}
