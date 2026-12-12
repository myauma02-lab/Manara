import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AcademyError } from './policy';

export const keySchema=z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const string=(max:number)=>z.string().trim().max(max);
const urlSchema=string(2048).refine(value=>{if(!value)return true;try{const u=new URL(value);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password;}catch{return false;}},'URL sumber harus HTTP/HTTPS');
const sourceSchema=z.object({title:string(240),publisher:string(160).default(''),url:urlSchema.default(''),locator:string(240).default('')}).strict();
const sources=z.array(sourceSchema).max(15).default([]);
const option=z.object({id:keySchema.optional(),label:string(500)}).strict();
const question=z.object({id:keySchema.optional(),prompt:string(2000),options:z.array(option).min(2).max(6),correctOptionId:keySchema.optional(),correctOptionIndex:z.number().int().min(0).max(5).optional(),explanation:string(4000)}).strict();
const blockSchema=z.discriminatedUnion('type',[
  z.object({id:keySchema.optional(),type:z.literal('TEXT'),payload:z.object({text:z.string().max(20000),html:z.string().max(150000).optional(),sources}).strict()}).strict(),
  z.object({id:keySchema.optional(),type:z.literal('VIDEO'),payload:z.object({provider:z.enum(['YOUTUBE','VIMEO']),videoId:string(32),title:string(160),durationMinutes:z.number().int().min(1).max(180),transcript:string(20000)}).strict()}).strict(),
  z.object({id:keySchema.optional(),type:z.literal('CASE_STUDY'),payload:z.object({title:string(160),context:string(20000),prompts:z.array(string(1000)).max(8),simulation:z.boolean(),sources}).strict()}).strict(),
  z.object({id:keySchema.optional(),type:z.literal('QUIZ'),payload:z.object({required:z.boolean(),assessmentVersion:z.number().int().positive().optional(),questions:z.array(question).min(1).max(10)}).strict()}).strict(),
  z.object({id:keySchema.optional(),type:z.literal('DOWNLOAD'),payload:z.object({mediaId:keySchema.or(z.literal('')),label:string(160),description:string(2000),kind:z.enum(['WORKSHEET','EXAMPLE_ANSWER','RESOURCE'])}).strict()}).strict(),
]);
const lessonSchema=z.object({id:keySchema.optional(),title:string(160),estimatedMinutes:z.number().int().min(1).max(180),required:z.boolean(),blocks:z.array(blockSchema).max(40)}).strict();
const moduleSchema=z.object({id:keySchema.optional(),title:string(160),lessons:z.array(lessonSchema).max(100)}).strict();
export const contentSchema=z.object({schemaVersion:z.literal(1).default(1),metadata:z.object({title:string(160).min(1),summary:string(1000).default(''),objectives:z.array(string(240)).max(8).default([]),coverMediaId:keySchema.or(z.literal('')).optional(),coverAlt:string(240).optional(),coverCredit:string(240).optional()}).strict(),modules:z.array(moduleSchema).max(20)}).strict().superRefine((value,ctx)=>{if(value.modules.flatMap(m=>m.lessons).length>100)ctx.addIssue({code:z.ZodIssueCode.custom,message:'Maksimal 100 pelajaran',path:['modules']});});
export type Content=z.infer<typeof contentSchema>;
export type Lesson=Content['modules'][number]['lessons'][number];
export type Block=Lesson['blocks'][number];
export type Quiz=Extract<Block,{type:'QUIZ'}>;
export const allLessons=(content:Content)=>content.modules.flatMap(m=>m.lessons);
const escape=(text:string)=>text.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]||c));
function safeHtml(text:string){return text.split(/\n\s*\n/).map(p=>'<p>'+escape(p).replace(/\n/g,'<br>')+'</p>').join('');}
export function readContent(raw:unknown):Content{const parsed=contentSchema.safeParse(raw);if(!parsed.success)throw new AcademyError(409,'CONTENT_UNSUPPORTED','Konten kursus perlu diperiksa oleh editor');return parsed.data;}
export function initialContent(title:string):Content{return {schemaVersion:1,metadata:{title,summary:'',objectives:[]},modules:[{id:randomUUID(),title:'Pengantar',lessons:[{id:randomUUID(),title:'Pelajaran pertama',estimatedMinutes:10,required:true,blocks:[{id:randomUUID(),type:'TEXT',payload:{text:'',html:'<p></p>',sources:[]}}]}]}]};}
const invalidId=()=>new AcademyError(422,'INVALID_CONTENT_ID','ID konten tidak sesuai draf');
const byId=<T extends {id?:string}>(a:T[])=>[...a].sort((a,b)=>(a.id||'').localeCompare(b.id||''));
function signature(b:Quiz){return JSON.stringify({required:b.payload.required,questions:byId(b.payload.questions).map(q=>({id:q.id,prompt:q.prompt,correctOptionId:q.correctOptionId,options:byId(q.options).map(o=>({id:o.id,label:o.label}))}))});}
export function normalizeContent(raw:unknown,old:Content,released?:Content){
  if(Buffer.byteLength(JSON.stringify(raw??null),'utf8')>2*1024*1024)throw new AcademyError(413,'BODY_LIMIT','Draf melebihi batas 2 MiB');
  const input=contentSchema.parse(raw),used=new Set<string>(),addedLessonIds:string[]=[];
  const oldLessons=allLessons(old),oldBlocks=new Map(oldLessons.flatMap(l=>l.blocks.map(b=>[b.id,{b,lessonId:l.id}] as const)));
  const published=new Map((released?allLessons(released):[]).flatMap(l=>l.blocks.filter((b):b is Quiz=>b.type==='QUIZ').map(b=>[b.id,b] as const)));
  function assign(value:string|undefined,allowed:Iterable<string|undefined>){if(value&&![...allowed].includes(value))throw invalidId();const id=value||randomUUID();if(used.has(id))throw invalidId();used.add(id);return id;}
  const content:Content={schemaVersion:1,metadata:input.metadata,modules:input.modules.map(m=>({id:assign(m.id,old.modules.map(m=>m.id)),title:m.title,lessons:m.lessons.map(l=>{
    const lessonId=assign(l.id,oldLessons.map(l=>l.id));if(!l.id)addedLessonIds.push(lessonId);
    return {id:lessonId,title:l.title,estimatedMinutes:l.estimatedMinutes,required:l.required,blocks:l.blocks.map(b=>{
      const id=assign(b.id,oldBlocks.keys()),prior=oldBlocks.get(b.id);
      if(b.id&&(!prior||prior.b.type!==b.type||prior.lessonId!==lessonId))throw invalidId();
      if(b.type==='TEXT')return {...b,id,payload:{...b.payload,html:safeHtml(b.payload.text)}};
      if(b.type!=='QUIZ')return {...b,id};
      const before=prior?.b.type==='QUIZ'?prior.b:undefined;
      const questions=b.payload.questions.map(q=>{
        const oldQ=before?.payload.questions.find(old=>old.id===q.id);
        const qid=assign(q.id,before?.payload.questions.map(old=>old.id)||[]);
        const options=q.options.map(o=>({id:assign(o.id,oldQ?.options.map(old=>old.id)||[]),label:o.label}));
        const index=q.correctOptionIndex??q.options.findIndex(o=>o.id&&o.id===q.correctOptionId);
        return {id:qid,prompt:q.prompt,options,...(options[index]?{correctOptionId:options[index].id}:{}),explanation:q.explanation};
      });
      const quiz:Quiz={id,type:'QUIZ',payload:{required:b.payload.required,questions,assessmentVersion:1}};
      const last=published.get(id);if(last)quiz.payload.assessmentVersion=(last.payload.assessmentVersion||1)+(signature(last)===signature(quiz)?0:1);
      return quiz;
    })};
  })}))};
  if(Buffer.byteLength(JSON.stringify(content),'utf8')>2*1024*1024)throw new AcademyError(413,'BODY_LIMIT','Draf melebihi batas 2 MiB');
  return {content,addedLessonIds};
}
const validSources=(items:z.infer<typeof sources>)=>items.length>0&&items.every(s=>s.title&&(s.url||s.locator));
export const validVideo=(p:Extract<Block,{type:'VIDEO'}>['payload'])=>p.provider==='YOUTUBE'?/^[A-Za-z0-9_-]{11}$/.test(p.videoId):/^\d{1,15}$/.test(p.videoId);
function validBlock(b:Block){
  if(!b.id)return false;
  switch(b.type){
    case 'TEXT':return !!b.payload.text.trim()&&validSources(b.payload.sources);
    case 'VIDEO':return !!b.payload.title&&validVideo(b.payload);
    case 'CASE_STUDY':return !!b.payload.title&&!!b.payload.context&&b.payload.prompts.length>0&&b.payload.prompts.every(Boolean)&&validSources(b.payload.sources);
    case 'DOWNLOAD':return !!b.payload.mediaId&&!!b.payload.label;
    case 'QUIZ':return !!b.payload.assessmentVersion&&b.payload.questions.every(q=>q.id&&q.prompt&&q.explanation&&q.options.every(o=>o.id&&o.label)&&new Set(q.options.map(o=>o.label.toLowerCase())).size===q.options.length&&q.options.some(o=>o.id===q.correctOptionId));
  }
}
export function validateRelease(content:Content){
  const lessons=allLessons(content);
  if(!content.metadata.summary||!content.metadata.objectives.length||content.metadata.objectives.some(o=>!o))throw new AcademyError(422,'RELEASE_INVALID','Lengkapi ringkasan dan tujuan belajar');
  if(content.metadata.coverMediaId&&!content.metadata.coverAlt)throw new AcademyError(422,'RELEASE_INVALID','Isi teks alternatif cover');
  if(!lessons.some(l=>l.required))throw new AcademyError(422,'RELEASE_INVALID','Tambahkan minimal satu pelajaran wajib');
  if(content.modules.some(m=>!m.id||!m.title||!m.lessons.length)||lessons.some(l=>!l.id||!l.title||!l.blocks.length||l.blocks.some(b=>!validBlock(b))))throw new AcademyError(422,'RELEASE_INVALID','Lengkapi seluruh blok, sumber, media, video dan kunci/pembahasan kuis');
}
export function publicOutline(content:Content){return content.modules.map(m=>({id:m.id,title:m.title,lessons:m.lessons.map(l=>({id:l.id,title:l.title,estimatedMinutes:l.estimatedMinutes,required:l.required,blockCount:l.blocks.length}))}));}
export const cardMeta=(content:Content)=>({title:content.metadata.title,summary:content.metadata.summary,objectives:content.metadata.objectives,coverMediaId:content.metadata.coverMediaId||null,coverAlt:content.metadata.coverAlt||'',coverCredit:content.metadata.coverCredit||'',estimatedMinutes:allLessons(content).reduce((sum,l)=>sum+l.estimatedMinutes,0),lessonCount:allLessons(content).length});
export const learnerLesson=(lesson:Lesson)=>({id:lesson.id,title:lesson.title,estimatedMinutes:lesson.estimatedMinutes,required:lesson.required,blocks:lesson.blocks.map(b=>{
  if(b.type==='QUIZ')return {id:b.id,type:b.type,payload:{required:b.payload.required,assessmentVersion:b.payload.assessmentVersion,questions:b.payload.questions.map(q=>({id:q.id,prompt:q.prompt,options:q.options.map(o=>({id:o.id,label:o.label}))}))}};
  if(b.type==='TEXT')return {id:b.id,type:b.type,payload:{text:b.payload.text,sources:b.payload.sources}};
  return b;
})});
export const cmsContent=(content:Content)=>({schemaVersion:1,metadata:content.metadata,modules:content.modules.map(m=>({id:m.id,title:m.title,lessons:m.lessons.map(l=>({...l,blocks:l.blocks.map(b=>b.type==='TEXT'?{id:b.id,type:b.type,payload:{text:b.payload.text,sources:b.payload.sources}}:b)}))}))});
export const quizInput=z.object({revisionId:keySchema,assessmentVersion:z.number().int().positive(),requestId:keySchema,answers:z.array(z.object({questionId:keySchema,optionId:keySchema}).strict()).min(1).max(10)}).strict();
export type QuizInput=z.infer<typeof quizInput>;
export function evaluateQuiz(quiz:Quiz,input:QuizInput){
  if(quiz.payload.assessmentVersion!==input.assessmentVersion)throw new AcademyError(409,'STALE_REVISION','Versi kuis berubah');
  const chosen=new Map(input.answers.map(a=>[a.questionId,a.optionId]));
  if(chosen.size!==input.answers.length||chosen.size!==quiz.payload.questions.length)throw new AcademyError(422,'QUIZ_INVALID','Jawab setiap pertanyaan tepat satu kali');
  const answers=quiz.payload.questions.map(q=>{const selectedOptionId=chosen.get(q.id!);if(!selectedOptionId||!q.options.some(o=>o.id===selectedOptionId)||!q.correctOptionId)throw new AcademyError(422,'QUIZ_INVALID','Pilihan atau kunci tidak valid');return {questionId:q.id!,selectedOptionId,correctOptionId:q.correctOptionId,correct:selectedOptionId===q.correctOptionId,explanation:q.explanation};});
  return {score:answers.filter(a=>a.correct).length,total:answers.length,answers};
}
export function mediaReferences(content:Content){return [...(content.metadata.coverMediaId?[{id:content.metadata.coverMediaId,kind:'COVER' as const}]:[]),...allLessons(content).flatMap(l=>l.blocks.flatMap(b=>b.type==='DOWNLOAD'&&b.payload.mediaId?[{id:b.payload.mediaId,kind:'DOWNLOAD' as const}]:[]))];}
