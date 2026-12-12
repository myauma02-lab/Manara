'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import type { SeriesRow } from '../../../../lib/academy/series';
import styles from '../../academy.module.css';

export default function SeriesList({ rows }: { rows: SeriesRow[] }) {
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => setReady(true), []);

  const matching = rows.filter(row => [row.slug, row.draft?.title, row.released?.title]
    .some(value => value?.toLowerCase().includes(query.trim().toLowerCase())));

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch('/api/academy/cms/series', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, ...(slug.trim() ? { slug: slug.trim() } : {}) }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Seri belum dapat dibuat.');
      router.push('/academy/cms/seri/' + result.data.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Seri belum dapat dibuat.');
      setBusy(false);
    }
  }

  return (
    <>
      <div className={styles.catalogToolbar}>
        <label className={styles.searchField}>
          <span>Cari seri</span>
          <input className={styles.input} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Judul atau slug" />
        </label>
        <button type="button" className={styles.button} aria-expanded={adding} disabled={!ready || busy} onClick={() => setAdding(!adding)}>
          {adding ? 'Tutup formulir' : '+ Buat seri'}
        </button>
      </div>
      {adding && (
        <form className={styles.panel} onSubmit={create}>
          <h2>Buat seri baru</h2>
          <label className={styles.field}><span>Judul seri</span><input required maxLength={160} value={title} onChange={event => setTitle(event.target.value)} /></label>
          <label className={styles.field}><span>Slug (opsional)</span><input maxLength={96} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" value={slug} onChange={event => setSlug(event.target.value)} /></label>
          {error && <p className={styles.error} role="alert">{error}</p>}
          <button className={styles.button} disabled={busy}>{busy ? 'Membuat…' : 'Buat draf seri'}</button>
        </form>
      )}
      {matching.length > 0 ? (
        <ul className={styles.seriesList}>
          {matching.map(row => (
            <li key={row.id} className={styles.seriesListItem}>
              <div>
                <h2>{row.draft?.title ?? row.released?.title}</h2>
                <p className={styles.small}>{row.slug}</p>
              </div>
              <div className={styles.horizontal}>
                <span className={row.visible ? styles.seriesActive : styles.pillOutline + ' ' + styles.pill}>
                  {row.visible ? 'Terbit v' + row.released?.version : row.released ? 'Nonaktif v' + row.released.version : 'Belum terbit'}
                </span>
                {row.draft && <span className={styles.pill}>{row.draft.state === 'REVIEW' ? 'Review' : 'Draf'} v{row.draft.version}</span>}
                <Link aria-label={'Kelola seri ' + (row.draft?.title ?? row.released?.title)} href={'/academy/cms/seri/' + row.id} className={styles.secondary}>Kelola →</Link>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className={styles.empty}>{query.trim() ? 'Tidak ada seri yang cocok.' : 'Buat draf untuk mulai menyusun seri.'}</p>}
    </>
  );
}
