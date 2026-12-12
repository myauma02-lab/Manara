import { Prisma } from '@prisma/client';
import slugify from 'slugify';
import { prisma } from '../utils/prisma';
import { AcademyError, canEditOwn, canCms, canPublish, permitsSession } from './policy';
import type { AcademyActor } from './sessions';
import { allLessons, cardMeta, cmsContent, initialContent, learnerLesson, normalizeContent, publicOutline, readContent, validateRelease, evaluateQuiz, mediaReferences, type QuizInput, type Content } from './content';

const revisionSelect={id:true,version:true,state:true,editVersion:true,content:true,reviewNote:true,publishedAt:true} satisfies Prisma.AcademyCourseRevisionSelect;
const courseSelect={id:true,slug:true,ownerId:true,visible:true,publishedRevisionId:true,draftRevisionId:true,updatedAt:true,publishedRevision:{select:revisionSelect},draftRevision:{select:revisionSelect}} satisfies Prisma.AcademyCourseSelect;
type Course=Prisma.AcademyCourseGetPayload<{select:typeof courseSelect}>;
type Db=Prisma.TransactionClient;
type Expected={draftRevisionId:string;editVersion:number};
const json=(content:Content)=>content as unknown as Prisma.InputJsonValue;
const unavailable=()=>new AcademyError(404,'COURSE_NOT_FOUND','Kursus tidak ditemukan atau belum tersedia');
const stale=()=>new AcademyError(409,'STALE_REVISION','Versi kursus sudah berubah. Muat ulang sebelum melanjutkan.');

export async function currentActor(tx:Db,actor:AcademyActor,purpose:'CMS'|'LEARN'){
  const s=await tx.academySession.findUnique({where:{id:actor.sessionId},select:{userId:true,purpose:true,authMethod:true,expiresAt:true,revokedAt:true,user:{select:{id:true,role:true,isActive:true}}}});
  if(!s||s.userId!==actor.id||s.revokedAt||s.expiresAt<=new Date()||!s.user.isActive||s.purpose!==purpose||!permitsSession(s.user.role,s.purpose,s.authMethod))throw new AcademyError(401,'SESSION_REQUIRED','Sesi Academy tidak valid');
  return {...actor,role:s.user.role};
}
export const transaction=<T>(work:(tx:Db)=>Promise<T>)=>prisma.$transaction(work,{isolationLevel:Prisma.TransactionIsolationLevel.Serializable,timeout:15000});
// Enrollment and completion commands are idempotent. Retry only a database
// conflict, never a stale release or other business-rule failure.
async function idempotent<T>(work:(tx:Db)=>Promise<T>):Promise<T>{
  for(let i=0;i<4;i++){try{return await transaction(work);}catch(error){const code=typeof error==='object'&&error!==null?(error as {code?:string}).code:undefined;if(!['P2002','P2034'].includes(code||'')||i===3)throw error;}}
  throw stale();
}
async function lockedCourse(tx:Db,id:string){
  await tx.$queryRaw`SELECT id FROM public.academy_courses WHERE id=${id} FOR UPDATE`;
  const course=await tx.academyCourse.findUnique({where:{id},select:courseSelect});if(!course)throw unavailable();return course;
}
function permitted(actor:AcademyActor,course:Course){if(!canEditOwn(actor.role,actor.id,course.ownerId))throw unavailable();}
function draftOf(course:Course,expected?:Expected){
  const draft=course.draftRevision;if(!draft)throw new AcademyError(409,'NO_DRAFT','Belum ada draf aktif. Buat revisi terlebih dahulu.');
  if(expected&&(draft.id!==expected.draftRevisionId||draft.editVersion!==expected.editVersion))throw stale();return draft;
}
function releaseOf(course:Course){if(!course.visible||!course.publishedRevision||course.publishedRevision.state!=='RELEASED')throw unavailable();return course.publishedRevision;}
function summary(course:Course){
  const publicMeta=course.publishedRevision?cardMeta(readContent(course.publishedRevision.content)):null;
  const draftMeta=course.draftRevision?cardMeta(readContent(course.draftRevision.content)):null;
  return {id:course.id,slug:course.slug,ownerId:course.ownerId,visible:course.visible,updatedAt:course.updatedAt,
    released:course.publishedRevision?{id:course.publishedRevision.id,version:course.publishedRevision.version,...publicMeta}:null,
    draft:course.draftRevision?{id:course.draftRevision.id,version:course.draftRevision.version,state:course.draftRevision.state,editVersion:course.draftRevision.editVersion,...draftMeta}:null};
}
function workspace(course:Course,role:string){const revision=course.draftRevision||course.publishedRevision;if(!revision)throw unavailable();return {...summary(course),canPublish:canPublish(role),revision:{id:revision.id,version:revision.version,state:revision.state,editVersion:revision.editVersion,reviewNote:revision.reviewNote,content:cmsContent(readContent(revision.content))}};}
async function txWorkspace(tx:Db,courseId:string,role:string){const course=await tx.academyCourse.findUniqueOrThrow({where:{id:courseId},select:courseSelect});return workspace(course,role);}

export async function listCms(actor:AcademyActor){const rows=await prisma.academyCourse.findMany({where:canPublish(actor.role)?{}:{ownerId:actor.id},select:courseSelect,orderBy:{updatedAt:'desc'},take:100});return rows.map(summary);}
export async function getWorkspace(actor:AcademyActor,id:string){const course=await prisma.academyCourse.findUnique({where:{id},select:courseSelect});if(!course)throw unavailable();permitted(actor,course);return workspace(course,actor.role);}
export async function createCourse(actor:AcademyActor,title:string,requestedSlug?:string){
  const slug=requestedSlug||slugify(title,{lower:true,strict:true,trim:true}).slice(0,96).replace(/-+$/,'');
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))throw new AcademyError(422,'SLUG_INVALID','Gunakan slug huruf kecil, angka dan tanda hubung');
  return transaction(async tx=>{
    const who=await currentActor(tx,actor,'CMS');if(!canCms(who.role))throw unavailable();
    if(await tx.academyCourse.findUnique({where:{slug},select:{id:true}}))throw new AcademyError(409,'SLUG_TAKEN','Slug sudah dipakai. Gunakan slug lain.');
    const course=await tx.academyCourse.create({data:{slug,ownerId:who.id}}),content=initialContent(title);
    await tx.academyLessonIdentity.createMany({data:allLessons(content).map(l=>({id:l.id!,courseId:course.id}))});
    const draft=await tx.academyCourseRevision.create({data:{courseId:course.id,version:1,authorId:who.id,content:json(content)}});
    await tx.academyCourse.update({where:{id:course.id},data:{draftRevisionId:draft.id}});
    return txWorkspace(tx,course.id,who.role);
  });
}

export async function saveDraft(actor:AcademyActor,id:string,expected:Expected,raw:unknown){return transaction(async tx=>{
  const who=await currentActor(tx,actor,'CMS'),course=await lockedCourse(tx,id);permitted(who,course);const draft=draftOf(course,expected);
  if(draft.state!=='DRAFT')throw new AcademyError(409,'STATE_CONFLICT','Draf sedang ditinjau. Kembalikan ke draf sebelum mengedit.');
  const {content,addedLessonIds}=normalizeContent(raw,readContent(draft.content),course.publishedRevision?readContent(course.publishedRevision.content):undefined);
  await validateMedia(tx,id,content); if(addedLessonIds.length)await tx.academyLessonIdentity.createMany({data:addedLessonIds.map(lessonId=>({id:lessonId,courseId:id}))});
  // Validate all stable lesson IDs against the owning course, including existing IDs.
  const ids=allLessons(content).map(l=>l.id!);if(await tx.academyLessonIdentity.count({where:{courseId:id,id:{in:ids}}})!==ids.length)throw new AcademyError(422,'INVALID_CONTENT_ID','Identitas pelajaran tidak sesuai kursus');
  const changed=await tx.academyCourseRevision.updateMany({where:{id:draft.id,editVersion:expected.editVersion,state:'DRAFT'},data:{content:json(content),editVersion:{increment:1}}});if(changed.count!==1)throw stale();
  await tx.academyCourse.update({where:{id},data:{updatedAt:new Date()}});return txWorkspace(tx,id,who.role);
});}

export async function beginRevision(actor:AcademyActor,id:string,publishedRevisionId:string){return transaction(async tx=>{
  const who=await currentActor(tx,actor,'CMS'),course=await lockedCourse(tx,id);permitted(who,course);
  if(course.draftRevision)throw new AcademyError(409,'STATE_CONFLICT','Draf aktif sudah tersedia');
  if(!course.publishedRevision||course.publishedRevision.id!==publishedRevisionId||course.publishedRevision.state!=='RELEASED')throw stale();
  const { _max }=await tx.academyCourseRevision.aggregate({where:{courseId:id},_max:{version:true}});
  const draft=await tx.academyCourseRevision.create({data:{courseId:id,version:(_max.version||0)+1,authorId:who.id,content:json(readContent(course.publishedRevision.content))}});
  await tx.academyCourse.update({where:{id},data:{draftRevisionId:draft.id}});return txWorkspace(tx,id,who.role);
});}

export async function transition(actor:AcademyActor,id:string,expected:Expected,action:'submit-review'|'return'|'publish',note?:string){return transaction(async tx=>{
  const who=await currentActor(tx,actor,'CMS'),course=await lockedCourse(tx,id);permitted(who,course);const draft=draftOf(course,expected);
  if(action!=='submit-review'&&!canPublish(who.role))throw new AcademyError(403,'PUBLISH_DENIED','Hanya editor yang berwenang melakukan tindakan ini');
  const requiredState=action==='submit-review'?'DRAFT':'REVIEW';if(draft.state!==requiredState)throw new AcademyError(409,'STATE_CONFLICT','Status draf tidak sesuai alur penerbitan');
  if(action!=='return'){
    const content=readContent(draft.content);validateRelease(content);await validateMedia(tx,id,content);const ids=allLessons(content).map(l=>l.id!);
    if(new Set(ids).size!==ids.length||await tx.academyLessonIdentity.count({where:{courseId:id,id:{in:ids}}})!==ids.length)throw new AcademyError(422,'INVALID_CONTENT_ID','Identitas pelajaran tidak sesuai kursus');
  }
  const now=new Date();let data:Prisma.AcademyCourseRevisionUncheckedUpdateManyInput;
  if(action==='submit-review')data={state:'REVIEW',reviewNote:null,reviewerId:null,reviewedAt:null,editVersion:{increment:1}};
  else if(action==='return')data={state:'DRAFT',reviewNote:note,reviewerId:who.id,reviewedAt:now,editVersion:{increment:1}};
  else data={state:'RELEASED',reviewerId:who.id,reviewedAt:now,publishedById:who.id,publishedAt:now,editVersion:{increment:1}};
  const updated=await tx.academyCourseRevision.updateMany({where:{id:draft.id,editVersion:expected.editVersion,state:requiredState},data});if(updated.count!==1)throw stale();
  await tx.academyCourse.update({where:{id},data:action==='publish'?{publishedRevisionId:draft.id,draftRevisionId:null,visible:true}:{updatedAt:now}});
  return txWorkspace(tx,id,who.role);
});}

export async function unpublishCourse(actor:AcademyActor,id:string,publishedRevisionId:string){return transaction(async tx=>{
  const who=await currentActor(tx,actor,'CMS'),course=await lockedCourse(tx,id);permitted(who,course);
  if(!canPublish(who.role))throw new AcademyError(403,'PUBLISH_DENIED','Izin unpublish diperlukan');
  if(!course.publishedRevision||course.publishedRevision.id!==publishedRevisionId)throw stale();
  if(course.visible)await tx.academyCourse.update({where:{id},data:{visible:false}});return txWorkspace(tx,id,who.role);
});}

export async function previewCourse(actor:AcademyActor,id:string,revisionId:string){
  const course=await prisma.academyCourse.findUnique({where:{id},select:courseSelect});if(!course)throw unavailable();permitted(actor,course);
  const revision=course.draftRevision;if(!revision||revision.id!==revisionId)throw stale();const content=readContent(revision.content);
  return {id:course.id,slug:course.slug,revisionId:revision.id,version:revision.version,...cardMeta(content),modules:content.modules.map(m=>({id:m.id,title:m.title,lessons:m.lessons.map(learnerLesson)}))};
}

export const publicSelect={id:true,slug:true,publishedRevision:{select:{state:true,content:true,publishedAt:true}}} satisfies Prisma.AcademyCourseSelect;
export const publicWhere={visible:true,publishedRevision:{is:{state:'RELEASED' as const}}};
export function courseCard(row:Prisma.AcademyCourseGetPayload<{select:typeof publicSelect}>){
  if(!row.publishedRevision)throw unavailable();
  return {id:row.id,slug:row.slug,...cardMeta(readContent(row.publishedRevision.content)),publishedAt:row.publishedRevision.publishedAt};
}
export async function catalog(){const rows=await prisma.academyCourse.findMany({where:publicWhere,select:publicSelect,orderBy:[{publishedRevision:{publishedAt:'desc'}},{id:'asc'}],take:100});return rows.map(courseCard);}
export async function publicDetail(slug:string){const row=await prisma.academyCourse.findFirst({where:{...publicWhere,slug},select:publicSelect});if(!row?.publishedRevision)throw unavailable();const content=readContent(row.publishedRevision.content);return {id:row.id,slug:row.slug,...cardMeta(content),publishedAt:row.publishedRevision.publishedAt,modules:publicOutline(content)};}

export function progressFor(content:Content,completedIds:string[],lastLessonId:string|null){
  const lessons=allLessons(content),done=new Set(completedIds),required=lessons.filter(l=>l.required),completed=required.filter(l=>l.id&&done.has(l.id)).length;
  const unfinishedRequired=required.find(l=>l.id&&!done.has(l.id));const last=lessons.find(l=>l.id===lastLessonId);
  const resume=(last&&!done.has(last.id!)?last:unfinishedRequired||last||lessons[0])?.id||null;
  return {completed,total:required.length,percent:required.length?Math.round(completed/required.length*100):0,finished:required.length>0&&completed===required.length,resumeLessonId:resume,completedLessonIds:lessons.filter(l=>l.id&&done.has(l.id)).map(l=>l.id!)};
}
const enrollmentProgressSelect={id:true,lastLessonId:true,progress:{select:{lessonId:true}}} satisfies Prisma.AcademyEnrollmentSelect;
async function ownEnrollment(tx:Db,userId:string,courseId:string){const row=await tx.academyEnrollment.findUnique({where:{userId_courseId:{userId,courseId}},select:enrollmentProgressSelect});if(!row)throw new AcademyError(404,'ENROLLMENT_NOT_FOUND','Mulai kursus terlebih dahulu');return row;}
export async function enrollCourse(actor:AcademyActor,id:string){return idempotent(async tx=>{
  const who=await currentActor(tx,actor,'LEARN'),course=await lockedCourse(tx,id),revision=releaseOf(course),content=readContent(revision.content);validateRelease(content);
  const row=await tx.academyEnrollment.upsert({where:{userId_courseId:{userId:who.id,courseId:id}},create:{userId:who.id,courseId:id},update:{},select:enrollmentProgressSelect});
  return {id:row.id,courseId:id,slug:course.slug,...progressFor(content,row.progress.map(p=>p.lessonId),row.lastLessonId)};
});}
export async function getLesson(actor:AcademyActor,courseId:string,lessonId:string){
  // One transaction snapshot for published pointer and actor's enrollment.
  return prisma.$transaction(async tx=>{
    await currentActor(tx,actor,'LEARN');const course=await tx.academyCourse.findUnique({where:{id:courseId},select:courseSelect});if(!course)throw unavailable();const revision=releaseOf(course),content=readContent(revision.content);
    const row=await ownEnrollment(tx,actor.id,courseId);const lesson=allLessons(content).find(l=>l.id===lessonId);if(!lesson)throw unavailable();
    return {courseId,slug:course.slug,title:content.metadata.title,revisionId:revision.id,modules:publicOutline(content),lesson:learnerLesson(lesson),quizAttempts:await lessonAttempts(tx,row.id,lesson),progress:progressFor(content,row.progress.map(p=>p.lessonId),row.lastLessonId)};
  },{isolationLevel:Prisma.TransactionIsolationLevel.RepeatableRead});
}
export async function updateProgress(actor:AcademyActor,courseId:string,lessonId:string,revisionId:string,complete:boolean){return idempotent(async tx=>{
  const who=await currentActor(tx,actor,'LEARN'),course=await lockedCourse(tx,courseId),revision=releaseOf(course);
  if(revision.id!==revisionId)throw stale();const content=readContent(revision.content);const lesson=allLessons(content).find(l=>l.id===lessonId);if(!lesson)throw unavailable();
  const row=await ownEnrollment(tx,who.id,courseId);
  if(complete){if(!row.progress.some(p=>p.lessonId===lessonId)){const attempts=await lessonAttempts(tx,row.id,lesson);if(!lesson.blocks.length||lesson.blocks.some(b=>b.type==='QUIZ'&&b.payload.required&&!attempts.some(a=>a.blockId===b.id)))throw new AcademyError(422,'LESSON_INCOMPLETE','Kirim semua kuis wajib sebelum menyelesaikan pelajaran');}
    await tx.academyLessonProgress.upsert({where:{enrollmentId_lessonId:{enrollmentId:row.id,lessonId}},create:{enrollmentId:row.id,courseId,lessonId},update:{}});}
  const updated=await tx.academyEnrollment.update({where:{id:row.id},data:{lastLessonId:lessonId,lastActivityAt:new Date()},select:enrollmentProgressSelect});
  return progressFor(content,updated.progress.map(p=>p.lessonId),updated.lastLessonId);
});}


async function validateMedia(tx:Db,courseId:string,content:Content){
  for(const ref of mediaReferences(content)){
    const media=await tx.academyMedia.findFirst({where:{id:ref.id,courseId,kind:ref.kind,readyAt:{not:null},deletedAt:null},select:{id:true}});
    if(!media)throw new AcademyError(422,'MEDIA_INVALID','Media bukan milik kursus atau belum siap');
  }
}
async function lessonAttempts(tx:Db,enrollmentId:string,lesson:ReturnType<typeof allLessons>[number]){
  const quizzes=lesson.blocks.filter(b=>b.type==='QUIZ');
  if(!quizzes.length)return [];
  const rows=await tx.academyQuizAttempt.findMany({where:{enrollmentId,lessonId:lesson.id,OR:quizzes.map(b=>({blockId:b.id,assessmentVersion:b.payload.assessmentVersion}))},select:{blockId:true,assessmentVersion:true,outcome:true}});
  return rows;
}
const canonical=(answers:QuizInput['answers'])=>JSON.stringify([...answers].sort((a,b)=>a.questionId.localeCompare(b.questionId)).map(a=>[a.questionId,a.optionId]));
function findQuiz(content:Content,lessonId:string,blockId:string){const b=allLessons(content).find(l=>l.id===lessonId)?.blocks.find(b=>b.id===blockId);if(!b||b.type!=='QUIZ')throw unavailable();return b;}
export async function submitQuiz(actor:AcademyActor,courseId:string,lessonId:string,blockId:string,input:QuizInput){return idempotent(async tx=>{
  const who=await currentActor(tx,actor,'LEARN'),course=await lockedCourse(tx,courseId),revision=releaseOf(course);
  if(revision.id!==input.revisionId)throw stale();
  const quiz=findQuiz(readContent(revision.content),lessonId,blockId),row=await ownEnrollment(tx,who.id,courseId),outcome=evaluateQuiz(quiz,input);
  const prior=await tx.academyQuizAttempt.findUnique({where:{enrollmentId_blockId_assessmentVersion:{enrollmentId:row.id,blockId,assessmentVersion:input.assessmentVersion}}});
  const request=await tx.academyQuizAttempt.findUnique({where:{enrollmentId_requestId:{enrollmentId:row.id,requestId:input.requestId}}});
  if(request&&request.id!==prior?.id)throw new AcademyError(409,'QUIZ_CONFLICT','ID pengiriman sudah dipakai');
  if(prior){if(canonical(prior.answers as QuizInput['answers'])!==canonical(input.answers))throw new AcademyError(409,'QUIZ_CONFLICT','Jawaban sudah dikirim');return {blockId,assessmentVersion:prior.assessmentVersion,outcome:prior.outcome};}
  const attempt=await tx.academyQuizAttempt.create({data:{enrollmentId:row.id,courseId,lessonId,releasedRevisionId:revision.id,blockId,assessmentVersion:input.assessmentVersion,requestId:input.requestId,answers:input.answers,outcome}});
  await tx.academyEnrollment.update({where:{id:row.id},data:{lastLessonId:lessonId,lastActivityAt:new Date()}});
  return {blockId,assessmentVersion:attempt.assessmentVersion,outcome:attempt.outcome};
});}
export async function previewQuiz(actor:AcademyActor,courseId:string,lessonId:string,blockId:string,input:QuizInput){return transaction(async tx=>{
  const who=await currentActor(tx,actor,'CMS'),course=await lockedCourse(tx,courseId);permitted(who,course);const draft=draftOf(course);
  if(draft.id!==input.revisionId)throw stale();
  return {blockId,assessmentVersion:input.assessmentVersion,outcome:evaluateQuiz(findQuiz(readContent(draft.content),lessonId,blockId),input)};
});}

const mediaSelect={id:true,kind:true,title:true,alt:true,mimeType:true,sizeBytes:true} satisfies Prisma.AcademyMediaSelect;
export async function uploadAccess(actor:AcademyActor,id:string){
  return transaction(async tx=>{const who=await currentActor(tx,actor,'CMS'),course=await lockedCourse(tx,id);permitted(who,course);if(draftOf(course).state!=='DRAFT')throw new AcademyError(409,'STATE_CONFLICT','Buka draf aktif sebelum upload');});
}
export async function registerMedia(actor:AcademyActor,id:string,media:{kind:'COVER'|'DOWNLOAD';privateRef:string;mimeType:string;sizeBytes:number;title:string;alt:string}){
  return transaction(async tx=>{const who=await currentActor(tx,actor,'CMS'),course=await lockedCourse(tx,id);permitted(who,course);if(draftOf(course).state!=='DRAFT')throw stale();
    return tx.academyMedia.create({data:{courseId:id,createdById:who.id,readyAt:new Date(),...media},select:mediaSelect});});
}
export async function listMedia(actor:AcademyActor,id:string){
  const c=await prisma.academyCourse.findUnique({where:{id},select:courseSelect});if(!c)throw unavailable();permitted(actor,c);
  return prisma.academyMedia.findMany({where:{courseId:id,readyAt:{not:null},deletedAt:null},select:mediaSelect,orderBy:{createdAt:'desc'},take:100});
}
async function mediaRef(tx:Db,id:string,courseId:string,kind:'COVER'|'DOWNLOAD'){
  const m=await tx.academyMedia.findFirst({where:{id,courseId,kind,readyAt:{not:null},deletedAt:null},select:{privateRef:true}});if(!m)throw unavailable();return m.privateRef;
}
export async function learnerMedia(actor:AcademyActor,courseId:string,lessonId:string,mediaId:string){return transaction(async tx=>{
  const who=await currentActor(tx,actor,'LEARN'),c=await lockedCourse(tx,courseId),r=releaseOf(c);await ownEnrollment(tx,who.id,courseId);
  if(!allLessons(readContent(r.content)).find(l=>l.id===lessonId)?.blocks.some(b=>b.type==='DOWNLOAD'&&b.payload.mediaId===mediaId))throw unavailable();
  return mediaRef(tx,mediaId,courseId,'DOWNLOAD');
});}
export async function previewMedia(actor:AcademyActor,courseId:string,mediaId:string,revisionId:string){return transaction(async tx=>{
  const who=await currentActor(tx,actor,'CMS'),c=await lockedCourse(tx,courseId);permitted(who,c);const r=draftOf(c);
  if(r.id!==revisionId)throw stale();const ref=mediaReferences(readContent(r.content)).find(m=>m.id===mediaId);if(!ref)throw unavailable();
  return {ref:await mediaRef(tx,mediaId,courseId,ref.kind),kind:ref.kind};
});}
export async function publicCover(mediaId:string){return transaction(async tx=>{
  const media=await tx.academyMedia.findFirst({where:{id:mediaId,kind:'COVER',readyAt:{not:null},deletedAt:null},select:{courseId:true,privateRef:true}});if(!media?.courseId)throw unavailable();
  const c=await lockedCourse(tx,media.courseId),r=releaseOf(c);
  if(readContent(r.content).metadata.coverMediaId!==mediaId)throw unavailable();
  return media.privateRef;
});}
