'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import type { CourseCard } from '../../../../../lib/academy/contracts';
import { seriesChoicesDto, seriesWorkspaceDto, type SeriesChoices, type SeriesMembership, type SeriesWorkspace } from '../../../../../lib/academy/series';
import styles from '../../../academy.module.css';

type Action = 'draft' | 'submit-review' | 'return' | 'publish' | 'unpublish' | 'revise';
const successText: Record<Action, string> = {
  draft: 'Draf seri tersimpan.',
  'submit-review': 'Seri diajukan untuk review.',
  return: 'Seri dikembalikan ke draf.',
  publish: 'Versi baru seri berhasil diterbitkan.',
  unpublish: 'Akses publik seri ditutup.',
  revise: 'Draf revisi seri dibuat.',
};

function CoursePicker({ add, selected, limit }: {
  add: (course: CourseCard) => void;
  selected: ReadonlySet<string>;
  limit: boolean;
}) {
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SeriesChoices | null>(null);
  const [requested, setRequested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await load(text.trim());
  }

  async function load(searchTerm: string, cursor?: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setRequested(true);
    try {
      const params = new URLSearchParams({ query: searchTerm, ...(cursor ? { after: cursor } : {}) });
      const response = await fetch('/api/academy/cms/series/choices?' + params, { cache: 'no-store' });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Kursus tidak dapat dimuat.');
      const choices = seriesChoicesDto(result.data);
      setQuery(searchTerm);
      setResults(choices);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Kursus tidak dapat dimuat.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={styles.seriesPicker}>
      <h3>Tambahkan kursus terbit</h3>
      <form onSubmit={search} className={styles.catalogToolbar}>
        <label className={styles.searchField}>
          <span>Cari kursus terbit</span>
          <input type="search" className={styles.input} maxLength={160} value={text} onChange={event => setText(event.target.value)} />
        </label>
        <button className={styles.secondary} disabled={busy || limit}>{busy ? 'Mencari…' : text ? 'Cari' : 'Tampilkan kursus'}</button>
      </form>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {limit && <p className={styles.small}>Seri dapat memuat hingga 30 kursus.</p>}
      {requested && results && (
        <div aria-busy={busy}>
          {results.courses.length ? (
            <ul className={styles.seriesList}>
              {results.courses.map(course => (
                <li className={styles.seriesChoice} key={course.id}>
                  <div><strong>{course.title}</strong><div className={styles.small}>{course.estimatedMinutes} menit</div></div>
                  <button type="button" className={styles.secondary} disabled={limit || selected.has(course.id)}
                    aria-label={'Tambahkan ' + course.title} onClick={() => add(course)}>
                    {selected.has(course.id) ? 'Ditambahkan' : '+ Tambah'}
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className={styles.small}>Tidak ada kursus yang cocok.</p>}
          {results.next && (
            <button type="button" className={styles.secondary} disabled={busy} onClick={() => load(query, results.next!)}>
              Halaman kursus berikutnya
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export default function SeriesBuilder({ initial }: { initial: SeriesWorkspace }) {
  const [workspace, setWorkspace] = useState(initial);
  const [title, setTitle] = useState(initial.revision.metadata.title);
  const [summary, setSummary] = useState(initial.revision.metadata.summary);
  const [objectives, setObjectives] = useState(initial.revision.metadata.objectives.join('\n'));
  const [members, setMembers] = useState(initial.revision.courses);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  useEffect(() => setReady(true), []);

  const draft = workspace.draft;
  const saved = workspace.revision;
  const editing = draft?.state === 'DRAFT';
  const editable = editing && ready && !busy;
  const dirty = title !== saved.metadata.title || summary !== saved.metadata.summary
    || objectives !== saved.metadata.objectives.join('\n')
    || members.length !== saved.courses.length
    || members.some((member, index) => member.courseId !== saved.courses[index]?.courseId || member.isSynthesis !== saved.courses[index]?.isSynthesis);
  const selected = new Set(members.map(member => member.courseId));
  const hasUnavailable = members.some(member => !member.course);
  const previewParams = draft ? new URLSearchParams({ draftRevisionId: draft.id, editVersion: String(draft.editVersion) }) : null;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function updateMembers(next: SeriesMembership[], message: string) {
    setMembers(next);
    setStatus(message);
  }

  function move(index: number, step: -1 | 1) {
    const target = index + step;
    if (!editable || target < 0 || target >= members.length) return;
    const next = [...members];
    [next[target], next[index]] = [next[index], next[target]];
    updateMembers(next, members[index].title + ' dipindahkan ke urutan ' + (target + 1) + '.');
  }

  async function act(action: Action) {
    if (!ready || busy) return;
    if (action === 'publish' && !window.confirm('Terbitkan versi seri ini?')) return;
    if (action === 'unpublish' && !window.confirm('Tutup akses publik ke seri ini?')) return;
    const outcomes = objectives.split('\n').map(objective => objective.trim()).filter(Boolean);
    if (action === 'draft' && (!title.trim() || outcomes.length > 8 || outcomes.some(objective => objective.length > 240))) {
      setError('Isi judul dan gunakan maksimal 8 tujuan belajar, masing-masing maksimal 240 karakter.');
      return;
    }

    setBusy(true);
    setError('');
    setStatus('');
    const expected = { draftRevisionId: draft?.id, editVersion: draft?.editVersion };
    let payload: unknown = expected;
    if (action === 'revise' || action === 'unpublish') payload = { publishedRevisionId: workspace.released?.id };
    if (action === 'return') payload = { ...expected, note };
    if (action === 'draft') payload = {
      ...expected,
      content: {
        metadata: { title, summary, objectives: outcomes },
        courses: members.map(({ courseId, isSynthesis }) => ({ courseId, isSynthesis })),
      },
    };

    try {
      const response = await fetch('/api/academy/cms/series/' + workspace.id + '/' + action, {
        method: action === 'draft' ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Tindakan seri belum berhasil.');
      const next = seriesWorkspaceDto(result.data);
      setWorkspace(next);
      setTitle(next.revision.metadata.title);
      setSummary(next.revision.metadata.summary);
      setObjectives(next.revision.metadata.objectives.join('\n'));
      setMembers(next.revision.courses);
      setNote('');
      setStatus(successText[action]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Tindakan seri belum berhasil.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className={styles.workspaceHeader}>
        <div><h1>Series Builder</h1><p className={styles.small}>{workspace.slug}{dirty ? ' · Perubahan belum disimpan' : ''}</p></div>
        {editing && <button type="button" disabled={!editable || !dirty} className={styles.button} onClick={() => act('draft')}>Simpan draf seri</button>}
      </header>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div role="status" className={status ? styles.seriesStatus : undefined}>{status}</div>
      <div className={styles.seriesBuilderGrid}>
        <section className={styles.panel} aria-labelledby="series-editor-heading">
          <h2 id="series-editor-heading">Metadata seri</h2>
          <label className={styles.field}><span>Judul seri</span><input required maxLength={160} disabled={!editable} value={title} onChange={event => setTitle(event.target.value)} /></label>
          <label className={styles.field}><span>Ringkasan seri</span><textarea maxLength={1000} disabled={!editable} value={summary} onChange={event => setSummary(event.target.value)} /></label>
          <label className={styles.field}><span>Tujuan belajar seri (satu per baris)</span><textarea maxLength={1927} disabled={!editable} value={objectives} onChange={event => setObjectives(event.target.value)} /></label>

          <div className={styles.sectionHead}><div><h2>Susunan kursus</h2><p className={styles.small}>Peserta dapat memulai dari kursus mana pun.</p></div><span className={styles.pill}>{members.length} kursus</span></div>
          {members.length ? (
            <ol className={styles.seriesOrder}>
              {members.map((member, index) => (
                <li className={styles.seriesListItem} key={member.courseId}>
                  <div>
                    <strong>{member.title}</strong>
                    <p className={styles.small}>{member.course ? member.course.estimatedMinutes + ' menit' : 'Kursus sedang nonaktif'}</p>
                    {member.isSynthesis && <span className={styles.seriesActive}>Kursus sintesis</span>}
                  </div>
                  {editing && (
                    <div className={styles.horizontal}>
                      <button type="button" className={styles.secondary} disabled={!editable} aria-disabled={index === 0 || undefined} aria-label={'Naikkan ' + member.title} onClick={() => move(index, -1)}>↑</button>
                      <button type="button" className={styles.secondary} disabled={!editable} aria-disabled={index === members.length - 1 || undefined} aria-label={'Turunkan ' + member.title} onClick={() => move(index, 1)}>↓</button>
                      <button type="button" className={styles.secondary} disabled={!editable} aria-pressed={member.isSynthesis}
                        aria-label={'Sintesis untuk ' + member.title}
                        onClick={() => updateMembers(members.map(item => ({ ...item, isSynthesis: item.courseId === member.courseId && !member.isSynthesis })), member.isSynthesis ? 'Penanda sintesis dihapus.' : member.title + ' ditandai sebagai sintesis.')}>
                        {member.isSynthesis ? 'Hapus sintesis' : 'Jadikan sintesis'}
                      </button>
                      <button type="button" disabled={!editable} className={styles.secondary} aria-label={'Keluarkan ' + member.title}
                        onClick={() => updateMembers(members.filter(item => item.courseId !== member.courseId), member.title + ' dikeluarkan dari susunan.')}>Keluarkan</button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          ) : <p className={styles.empty}>Pilih minimal satu kursus terbit untuk mengisi seri.</p>}
          {editable && <CoursePicker selected={selected} limit={members.length >= 30} add={course => {
            if (selected.has(course.id) || members.length >= 30) return;
            updateMembers([...members, { courseId: course.id, course, title: course.title, isSynthesis: false }], course.title + ' ditambahkan.');
          }} />}
        </section>

        <aside className={styles.panel} aria-labelledby="series-publication-heading">
          <h2 id="series-publication-heading">Publikasi seri</h2>
          <dl className={styles.versionList}>
            <div><dt>Versi publik</dt><dd>{workspace.visible ? 'Terbit v' + workspace.released?.version : workspace.released ? 'Nonaktif v' + workspace.released.version : 'Belum terbit'}</dd></div>
            <div><dt>Versi kerja</dt><dd>{draft ? (draft.state === 'REVIEW' ? 'Review' : 'Draf') + ' v' + draft.version : 'Belum ada revisi baru'}</dd></div>
          </dl>
          {saved.reviewNote && <p className={styles.notice}><strong>Catatan review</strong><br />{saved.reviewNote}</p>}
          {hasUnavailable && <p className={styles.error}>Aktifkan atau keluarkan kursus nonaktif sebelum penerbitan.</p>}
          <div className={styles.actionStack}>
            {previewParams && !dirty && <Link className={styles.secondary} href={'/academy/cms/seri/' + workspace.id + '/preview?' + previewParams}>Pratinjau seri →</Link>}
            {editing && <button type="button" className={styles.button} disabled={!editable || dirty || hasUnavailable} onClick={() => act('submit-review')}>Ajukan review</button>}
            {draft?.state === 'REVIEW' && (
              <>
                <button type="button" className={styles.button} disabled={!ready || busy || hasUnavailable} onClick={() => act('publish')}>Terbitkan seri</button>
                <label className={styles.field}><span>Catatan pengembalian draf</span><textarea maxLength={1000} value={note} onChange={event => setNote(event.target.value)} /></label>
                <button type="button" className={styles.secondary} disabled={!ready || busy || !note.trim()} onClick={() => act('return')}>Kembalikan ke draf</button>
              </>
            )}
            {!draft && workspace.released && <button type="button" className={styles.button} disabled={!ready || busy} onClick={() => act('revise')}>Buat revisi seri</button>}
            {workspace.visible && (
              <>
                <Link className={styles.secondary} href={'/academy/seri/' + workspace.slug}>Lihat seri terbit ↗</Link>
                <button type="button" className={styles.secondary + ' ' + styles.danger} disabled={!ready || busy} onClick={() => act('unpublish')}>Tutup akses publik</button>
              </>
            )}
          </div>
          {dirty && <p className={styles.small}>Simpan draf untuk membuka pratinjau dan mengajukan review.</p>}
        </aside>
      </div>
    </>
  );
}
