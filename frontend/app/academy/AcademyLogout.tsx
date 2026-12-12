'use client';
import { useState } from 'react';
import styles from './academy.module.css';
export default function AcademyLogout(){
  const [pending,setPending]=useState(false),[error,setError]=useState('');
  async function logout(){setPending(true);setError('');try{const res=await fetch('/api/academy/session/logout',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});if(!res.ok)throw Error();window.location.replace('/academy/masuk');}catch{setError('Tidak dapat mencabut sesi. Coba lagi.');setPending(false);}}
  return <div><button className={styles.secondary} disabled={pending} onClick={logout}>{pending?'Keluar…':'Keluar Academy'}</button>{error&&<p className={styles.error} role="alert">{error}</p>}</div>;
}
