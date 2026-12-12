import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma';
import { AcademyError, isAcademyRole, type Purpose } from './policy';
import { readContent, cardMeta } from './content';
import { currentActor, progressFor } from './courses';
import type { AcademyActor } from './sessions';

const enrollmentSelect = {
  id:true, courseId:true, lastLessonId:true, startedAt:true, lastActivityAt:true,
  course:{select:{slug:true,visible:true,publishedRevisionId:true,publishedRevision:{select:{state:true,content:true}}}},
  progress:{select:{lessonId:true}},
  _count:{select:{progress:true}},
} satisfies Prisma.AcademyEnrollmentSelect;

function enrollmentDto(row: Prisma.AcademyEnrollmentGetPayload<{select:typeof enrollmentSelect}>) {
  const available = row.course.visible && !!row.course.publishedRevisionId && row.course.publishedRevision?.state==='RELEASED';
  const content=available?readContent(row.course.publishedRevision!.content):null;
  const progress=content?progressFor(content,row.progress.map(p=>p.lessonId),row.lastLessonId):null;
  return { id:row.id, courseId:row.courseId, available, slug:available?row.course.slug:null,
    lastLessonId:available?row.lastLessonId:null, startedAt:row.startedAt,lastActivityAt:row.lastActivityAt,
    historicalCompletedCount:row._count.progress, title:content?content.metadata.title:null, summary:content?content.metadata.summary:null,
    estimatedMinutes:content?cardMeta(content).estimatedMinutes:null,coverMediaId:content?.metadata.coverMediaId||null,coverAlt:content?.metadata.coverAlt||"",progress };
}

export async function ownEnrollments(userId:string){
  const rows=await prisma.academyEnrollment.findMany({where:{userId},select:enrollmentSelect,orderBy:{lastActivityAt:'desc'},take:100});
  return rows.map(enrollmentDto);
}
export async function ownEnrollment(userId:string,id:string){
  const row=await prisma.academyEnrollment.findFirst({where:{id,userId},select:enrollmentSelect});
  if(!row)throw new AcademyError(404,'ENROLLMENT_NOT_FOUND','Riwayat belajar tidak ditemukan');
  return enrollmentDto(row);
}

export async function ownAcademyExport(actor: AcademyActor) {
  return prisma.$transaction(async tx => {
    const account = await currentActor(tx, actor, 'LEARN');
    const profile = await tx.user.findUniqueOrThrow({
      where: { id: account.id }, select: { name: true, email: true },
    });
    const enrollments = await tx.academyEnrollment.findMany({
      where: { userId: account.id },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
      select: {
        courseId: true,
        startedAt: true,
        lastActivityAt: true,
        lastLessonId: true,
        progress: {
          orderBy: [{ completedAt: 'asc' }, { lessonId: 'asc' }],
          select: { lessonId: true, completedAt: true },
        },
        attempts: {
          orderBy: [{ submittedAt: 'asc' }, { id: 'asc' }],
          select: { lessonId: true, blockId: true, assessmentVersion: true, outcome: true, submittedAt: true },
        },
      },
    });
    return {
      version: 1,
      exportedAt: new Date(),
      profile,
      enrollments: enrollments.map(enrollment => ({
        courseId: enrollment.courseId,
        startedAt: enrollment.startedAt,
        lastActivityAt: enrollment.lastActivityAt,
        lastLessonId: enrollment.lastLessonId,
        completedLessons: enrollment.progress,
        quizAttempts: enrollment.attempts.map(({ outcome, ...attempt }) => {
          const score = outcome && typeof outcome === 'object' && !Array.isArray(outcome) ? outcome : {};
          return {
            ...attempt,
            score: typeof score.score === 'number' ? score.score : null,
            total: typeof score.total === 'number' ? score.total : null,
          };
        }),
      })),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

// Leadership grants exclusively Academy-scoped authority to an already
// registered Google Academy account; never changes a Manara staff role.
export async function changeAcademyRole(actorId:string,userId:string,expectedRole:'ACADEMY_LEARNER'|'ACADEMY_ADMIN',role:'ACADEMY_LEARNER'|'ACADEMY_ADMIN'){
  return prisma.$transaction(async tx=>{
    const actor=await tx.user.findUnique({where:{id:actorId},select:{role:true,isActive:true}});
    if(!actor?.isActive||!['SEKJEN','SUPERADMIN'].includes(actor.role))throw new AcademyError(403,'ROLE_DENIED','Hanya pimpinan yang dapat mengelola Admin Course');
    const target=await tx.user.findUnique({where:{id:userId},select:{id:true,role:true,isActive:true,academyIdentities:{select:{id:true},take:1}}});
    if(!target?.isActive||!isAcademyRole(target.role)||!target.academyIdentities.length)throw new AcademyError(404,'ACCOUNT_NOT_FOUND','Akun Academy tidak ditemukan');
    if(target.role!==expectedRole)throw new AcademyError(409,'ROLE_CONFLICT','Role sudah berubah. Muat ulang.');
    if(target.role===role)return {id:userId,role};
    const changed=await tx.user.updateMany({where:{id:userId,role:expectedRole,isActive:true},data:{role}});
    if(changed.count!==1)throw new AcademyError(409,'ROLE_CONFLICT','Role sudah berubah. Muat ulang.');
    await tx.academySession.updateMany({where:{userId,revokedAt:null},data:{revokedAt:new Date()}});
    await tx.academyRoleChange.create({data:{actorId,userId,fromRole:expectedRole,toRole:role}});
    return {id:userId,role};
  },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
}
