type ProgressExport = {
  exportedAt: string;
  profile: { name: string; email: string };
  enrollments: {
    courseId: string; startedAt: string; lastActivityAt: string; lastLessonId: string | null;
    completedLessons: { lessonId: string; completedAt: string }[];
    quizAttempts: {
      lessonId: string; blockId: string; assessmentVersion: number; submittedAt: string;
      score: number | null; total: number | null;
    }[];
  }[];
};

export function progressExportDto(data: ProgressExport) {
  return {
    version: 1,
    exportedAt: data.exportedAt,
    profile: { name: data.profile.name, email: data.profile.email },
    enrollments: data.enrollments.map(row => ({
      courseId: row.courseId,
      startedAt: row.startedAt,
      lastActivityAt: row.lastActivityAt,
      lastLessonId: row.lastLessonId,
      completedLessons: row.completedLessons.map(lesson => ({
        lessonId: lesson.lessonId, completedAt: lesson.completedAt,
      })),
      quizAttempts: row.quizAttempts.map(attempt => ({
        lessonId: attempt.lessonId, blockId: attempt.blockId, assessmentVersion: attempt.assessmentVersion,
        submittedAt: attempt.submittedAt, score: attempt.score, total: attempt.total,
      })),
    })),
  };
}
