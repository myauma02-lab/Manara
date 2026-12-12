// Explicit client-visible contracts; never spread database revisions/session objects.
export type Source={title:string;publisher:string;url:string;locator:string};
export type TextBlock={id?:string;type:'TEXT';payload:{text:string;sources:Source[]}};
export type VideoBlock={id?:string;type:'VIDEO';payload:{provider:'YOUTUBE'|'VIMEO';videoId:string;title:string;durationMinutes:number;transcript:string}};
export type CaseBlock={id?:string;type:'CASE_STUDY';payload:{title:string;context:string;prompts:string[];simulation:boolean;sources:Source[]}};
export type Option={id?:string;label:string};
export type Question={id?:string;prompt:string;options:Option[];correctOptionId?:string;correctOptionIndex?:number;explanation?:string};
export type QuizBlock={id?:string;type:'QUIZ';payload:{required:boolean;assessmentVersion?:number;questions:Question[]}};
export type DownloadBlock={id?:string;type:'DOWNLOAD';payload:{mediaId:string;label:string;description:string;kind:'WORKSHEET'|'EXAMPLE_ANSWER'|'RESOURCE'}};
export type Block=TextBlock|VideoBlock|CaseBlock|QuizBlock|DownloadBlock;
export type QuizOutcome={score:number;total:number;answers:{questionId:string;selectedOptionId:string;correctOptionId:string;correct:boolean;explanation:string}[]};
export type QuizAttempt={blockId:string;assessmentVersion:number;outcome:QuizOutcome};
export type Media={id:string;kind:'COVER'|'DOWNLOAD';title:string|null;alt:string|null;mimeType:string;sizeBytes:number};
export type Lesson={id?:string;title:string;estimatedMinutes:number;required:boolean;blocks:Block[]};
export type Content={schemaVersion:1;metadata:{title:string;summary:string;objectives:string[];coverMediaId?:string;coverAlt?:string;coverCredit?:string};modules:{id?:string;title:string;lessons:Lesson[]}[]};
export type Meta={title:string;summary:string;objectives:string[];coverMediaId?:string|null;coverAlt?:string;coverCredit?:string;estimatedMinutes:number;lessonCount:number};
export type CourseCard=Meta&{id:string;slug:string;publishedAt:string};
export type OutlineModule={id:string;title:string;lessons:{id:string;title:string;estimatedMinutes:number;required:boolean;blockCount:number}[]};
export type PublicCourse=CourseCard&{modules:OutlineModule[];series:{slug:string;title:string;isSynthesis:boolean}[]};
export type RevisionState='DRAFT'|'REVIEW'|'RELEASED';
export type CmsRow={id:string;slug:string;ownerId:string;visible:boolean;updatedAt:string;released:(Meta&{id:string;version:number})|null;draft:(Meta&{id:string;version:number;state:RevisionState;editVersion:number})|null};
export type Workspace=CmsRow&{canPublish:boolean;revision:{id:string;version:number;state:RevisionState;editVersion:number;reviewNote:string|null;content:Content}};
export type Progress={completed:number;total:number;percent:number;finished:boolean;resumeLessonId:string|null;completedLessonIds:string[]};
export type Player={courseId:string;slug:string;title:string;revisionId:string;modules:OutlineModule[];lesson:Lesson;quizAttempts:QuizAttempt[];progress:Progress};
export type Enrollment={id:string;courseId:string;available:boolean;slug:string|null;lastLessonId:string|null;startedAt:string;lastActivityAt:string;historicalCompletedCount:number;title:string|null;summary:string|null;estimatedMinutes:number|null;coverMediaId?:string|null;coverAlt?:string;progress:Progress|null};
export type Preview=Meta&{id:string;slug:string;revisionId:string;version:number;modules:Content['modules']};
const arr=(value:any):any[]=>Array.isArray(value)?value:[];
const strings=(value:any):string[]=>arr(value).filter(v=>typeof v==='string');
const metaDto=(x:any):Meta=>({title:x.title,summary:x.summary,objectives:strings(x.objectives),estimatedMinutes:x.estimatedMinutes,lessonCount:x.lessonCount,coverMediaId:x.coverMediaId||null,coverAlt:x.coverAlt||"",coverCredit:x.coverCredit||""});
export const cardDto=(x:any):CourseCard=>({id:x.id,slug:x.slug,publishedAt:x.publishedAt,...metaDto(x)});
export const outlineDto=(x:any):OutlineModule[]=>arr(x).map(m=>({id:m.id,title:m.title,lessons:arr(m.lessons).map(l=>({id:l.id,title:l.title,estimatedMinutes:l.estimatedMinutes,required:l.required===true,blockCount:l.blockCount}))}));
export const publicCourseDto=(x:any):PublicCourse=>({...cardDto(x),modules:outlineDto(x.modules),series:arr(x.series).map(s=>({slug:s.slug,title:s.title,isSynthesis:s.isSynthesis===true}))});
const sourcesDto=(value:any):Source[]=>arr(value).map(s=>({title:s.title,publisher:s.publisher,url:s.url,locator:s.locator}));
function blockDto(b:any,cms:boolean):Block|null{
  const p=b.payload||{};
  switch(b.type){
    case 'TEXT':return {id:b.id,type:'TEXT',payload:{text:p.text||'',sources:sourcesDto(p.sources)}};
    case 'VIDEO':return {id:b.id,type:'VIDEO',payload:{provider:p.provider,videoId:p.videoId,title:p.title,durationMinutes:p.durationMinutes,transcript:p.transcript}};
    case 'CASE_STUDY':return {id:b.id,type:'CASE_STUDY',payload:{title:p.title,context:p.context,prompts:strings(p.prompts),simulation:p.simulation===true,sources:sourcesDto(p.sources)}};
    case 'DOWNLOAD':return {id:b.id,type:'DOWNLOAD',payload:{mediaId:p.mediaId,label:p.label,description:p.description,kind:p.kind}};
    case 'QUIZ':return {id:b.id,type:'QUIZ',payload:{required:p.required===true,assessmentVersion:p.assessmentVersion,questions:arr(p.questions).map(q=>({id:q.id,prompt:q.prompt,options:arr(q.options).map(o=>({id:o.id,label:o.label})),...(cms?{correctOptionId:q.correctOptionId,explanation:q.explanation||''}:{})}))}};
    default:return null;
  }
}
export const lessonDto=(l:any,cms=false):Lesson=>({id:l.id,title:l.title,estimatedMinutes:l.estimatedMinutes,required:l.required===true,blocks:arr(l.blocks).map(b=>blockDto(b,cms)).filter((b):b is Block=>!!b)});
const modulesDto=(x:any,cms=false):Content['modules']=>arr(x).map(m=>({id:m.id,title:m.title,lessons:arr(m.lessons).map(l=>lessonDto(l,cms))}));
export const attemptDto=(x:any):QuizAttempt=>({blockId:x.blockId,assessmentVersion:x.assessmentVersion,outcome:{score:x.outcome.score,total:x.outcome.total,answers:arr(x.outcome.answers).map(a=>({questionId:a.questionId,selectedOptionId:a.selectedOptionId,correctOptionId:a.correctOptionId,correct:a.correct===true,explanation:a.explanation}))}});
export const mediaDto=(x:any):Media=>({id:x.id,kind:x.kind,title:x.title,alt:x.alt,mimeType:x.mimeType,sizeBytes:x.sizeBytes});
export const cmsRowDto=(x:any):CmsRow=>({id:x.id,slug:x.slug,ownerId:x.ownerId,visible:x.visible===true,updatedAt:x.updatedAt,released:x.released?{id:x.released.id,version:x.released.version,...metaDto(x.released)}:null,draft:x.draft?{id:x.draft.id,version:x.draft.version,state:x.draft.state,editVersion:x.draft.editVersion,...metaDto(x.draft)}:null});
export const workspaceDto=(x:any):Workspace=>({...cmsRowDto(x),canPublish:x.canPublish===true,revision:{id:x.revision.id,version:x.revision.version,state:x.revision.state,editVersion:x.revision.editVersion,reviewNote:x.revision.reviewNote,content:{schemaVersion:1,metadata:{title:x.revision.content.metadata.title,summary:x.revision.content.metadata.summary,objectives:strings(x.revision.content.metadata.objectives),coverMediaId:x.revision.content.metadata.coverMediaId||"",coverAlt:x.revision.content.metadata.coverAlt||"",coverCredit:x.revision.content.metadata.coverCredit||""},modules:modulesDto(x.revision.content.modules,true)}}});
export const previewDto=(x:any):Preview=>({id:x.id,slug:x.slug,revisionId:x.revisionId,version:x.version,...metaDto(x),modules:modulesDto(x.modules)});
export const progressDto=(x:any):Progress=>({completed:x.completed,total:x.total,percent:x.percent,finished:x.finished===true,resumeLessonId:x.resumeLessonId||null,completedLessonIds:strings(x.completedLessonIds)});
export const playerDto=(x:any):Player=>({courseId:x.courseId,slug:x.slug,title:x.title,revisionId:x.revisionId,modules:outlineDto(x.modules),lesson:lessonDto(x.lesson),quizAttempts:arr(x.quizAttempts).map(attemptDto),progress:progressDto(x.progress)});
export const enrollmentDto=(x:any):Enrollment=>({id:x.id,courseId:x.courseId,available:x.available===true,slug:x.available?x.slug:null,lastLessonId:x.available?x.lastLessonId:null,startedAt:x.startedAt,lastActivityAt:x.lastActivityAt,historicalCompletedCount:x.historicalCompletedCount,title:x.available?x.title:null,summary:x.available?x.summary:null,estimatedMinutes:x.available?x.estimatedMinutes:null,coverMediaId:x.available?x.coverMediaId||null:null,coverAlt:x.available?x.coverAlt||"":"" ,progress:x.available&&x.progress?progressDto(x.progress):null});
