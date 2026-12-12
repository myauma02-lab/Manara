'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { Player, Progress, QuizAttempt } from '../../../../../lib/academy/contracts';
import LessonBlocks from '../../../LessonBlocks';
import { Outline, ProgressBar } from '../../../CourseElements';
import styles from '../../../academy.module.css';

export default function LessonPlayer({ initial }: { initial: Player }) {
  const [progress, setProgress] = useState<Progress>(initial.progress);
  const [saving, setSaving] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempts, setAttempts] = useState<QuizAttempt[]>(initial.quizAttempts);
  const { courseId, revisionId, slug, lesson } = initial;
  const lessonId = lesson.id!;
  const lessons = initial.modules.flatMap(module => module.lessons);
  const current = lessons.findIndex(item => item.id === lessonId);
  const next = lessons[current + 1];
  const previous = lessons[current - 1];
  const done = progress.completedLessonIds.includes(lessonId);
  const pending = lesson.blocks.some(block => block.type === 'QUIZ' && block.payload.required
    && !attempts.some(attempt => attempt.blockId === block.id && attempt.assessmentVersion === block.payload.assessmentVersion));

  useEffect(() => {
    const controller = new AbortController();
    setSaving(true);
    setProgress(initial.progress);
    setAttempts(initial.quizAttempts);
    setError('');
    setNotice('');
    async function resume() {
      try {
        const response = await fetch('/api/academy/me/courses/' + courseId + '/resume', {
          method: 'PUT', cache: 'no-store', signal: controller.signal,
          headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ lessonId, revisionId }),
        });
        const result = await response.json();
        if (!response.ok || !result.success) throw new Error(result.message || 'Posisi belajar tidak dapat disimpan.');
        if (!controller.signal.aborted) setProgress(result.data);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Posisi belajar tidak dapat disimpan.');
      } finally {
        if (!controller.signal.aborted) setSaving(false);
      }
    }
    void resume();
    return () => controller.abort();
  }, [courseId, lessonId, revisionId, initial.progress, initial.quizAttempts]);

  async function complete() {
    if (saving || done || pending) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/academy/learn/' + courseId + '/lessons/' + lessonId + '/complete', {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revisionId }),
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Progres belum tersimpan.');
      setProgress(result.data);
      setNotice(result.data.finished ? 'Selamat, seluruh pelajaran wajib selesai.' : 'Pelajaran ditandai selesai.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Progres belum tersimpan.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <nav className={styles.breadcrumb} aria-label="Jejak navigasi">
        <Link href="/academy/saya">← Belajar Saya</Link><span aria-hidden="true">›</span><Link href={'/academy/kursus/' + slug}>{initial.title}</Link>
      </nav>
      <div className={styles.playerGrid}>
        <article className={styles.card + ' ' + styles.playerArticle}>
          <div className={styles.metaLine}>{lesson.estimatedMinutes} menit · {lesson.required ? 'Pelajaran wajib' : 'Pelajaran opsional'}</div>
          <h1 className={styles.playerTitle}>{lesson.title}</h1>
          <details className={styles.mobileMaterial}>
            <summary>Materi kursus <span>{progress.completed}/{progress.total} selesai</span></summary>
            <Outline slug={slug} selected={lessonId} modules={initial.modules} progress={progress} />
          </details>
          <LessonBlocks lesson={lesson} courseId={courseId} revisionId={revisionId} attempts={attempts}
            onAttempt={attempt => setAttempts(old => [...old.filter(item => item.blockId !== attempt.blockId), attempt])} />
          {pending && !done && <p className={styles.small} role="status">Selesaikan kuis wajib sebelum menandai pelajaran selesai.</p>}
          {error && <p className={styles.error} role="alert">{error} <button type="button" className={styles.secondary} onClick={() => window.location.reload()}>Muat ulang</button></p>}
          {notice && <p className={styles.notice} role="status">{notice}</p>}
          <div className={styles.footerActions}>
            <div>{previous && <Link className={styles.secondary} href={'/academy/belajar/' + slug + '/' + previous.id}>← Sebelumnya</Link>}</div>
            <div className={styles.horizontal}>
              {done ? <span className={styles.seriesActive}>✓ Selesai</span> : (
                <button type="button" className={styles.button} disabled={saving || pending} onClick={complete}>
                  {saving ? 'Menyimpan…' : 'Tandai selesai ✓'}
                </button>
              )}
              {next && <Link className={styles.secondary} href={'/academy/belajar/' + slug + '/' + next.id}>Berikutnya →</Link>}
              {progress.finished && <Link className={styles.secondary} href="/academy/saya">Kembali ke dashboard</Link>}
            </div>
          </div>
        </article>
        <aside className={styles.panel + ' ' + styles.playerSidebar}>
          <h2>Progres kursus</h2>
          <ProgressBar progress={progress} />
          <hr className={styles.rule} />
          <h2>Materi pembelajaran</h2>
          <Outline slug={slug} selected={lessonId} modules={initial.modules} progress={progress} />
        </aside>
      </div>
    </>
  );
}
