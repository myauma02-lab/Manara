'use client';

import { useState } from 'react';
import type { CourseCard } from '../../lib/academy/contracts';
import { CourseTile } from './CourseElements';
import styles from './academy.module.css';

export default function CatalogCourses({ courses }: { courses: CourseCard[] }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLocaleLowerCase('id');
  const results = courses.filter(course => [course.title, course.summary].some(value => value.toLocaleLowerCase('id').includes(term)));

  return (
    <>
      <div className={styles.catalogToolbar}>
        <label className={styles.searchField}>
          <span>Cari di katalog</span>
          <input className={styles.input} type="search" maxLength={160} value={query} onChange={event => setQuery(event.target.value)} placeholder="Judul atau topik" />
        </label>
        <span role="status" className={styles.small}>{results.length} kursus{term ? ' ditemukan' : ' terbit'}</span>
      </div>
      {results.length > 0
        ? <div className={styles.courseGrid}>{results.map(course => <CourseTile key={course.id} course={course} />)}</div>
        : <p className={styles.empty}>Coba kata kunci lain atau kosongkan pencarian.</p>}
    </>
  );
}
