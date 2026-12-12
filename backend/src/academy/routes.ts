import { Router, type RequestHandler, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import multer from 'multer';
import { AppError } from '../middleware/errorHandler';
import { authorizedMediaUrl, r2MulterStorage, removeR2Upload, storageProvider } from '../services/r2Storage';
import { prisma } from '../utils/prisma';
import { authenticateStaff, requireAdmin, type AuthRequest } from '../middleware/auth';
import { requireAcademyBff } from './config';
import { AcademyError, canPublish, canEditOwn, safeReturnTo } from './policy';
import { authenticateAcademy, requireAcademyLearn, requireAcademyCms, issueSession, readAcademyToken, revokeSession, type AcademyRequest } from './sessions';
import { startGoogleLogin, completeGoogleLogin, type GoogleExchange } from './google';
import { ownAcademyExport, ownEnrollment, ownEnrollments, changeAcademyRole } from './access';
import { keySchema, quizInput } from './content';
import { listCms,getWorkspace,createCourse,saveDraft,beginRevision,transition,unpublishCourse,previewCourse,catalog,publicDetail,enrollCourse,getLesson,updateProgress,submitQuiz,previewQuiz,listMedia,uploadAccess,registerMedia,learnerMedia,previewMedia,publicCover } from './courses';
import {
  createSeries, listSeriesCms, previewSeries, publicCourseSeries, publicSeries, publicSeriesList,
  reviseSeries, saveSeries, seriesCourseChoices, seriesDraftSchema, seriesWorkspace,
  transitionSeries, unpublishSeries,
} from './series';

const purpose = z.enum(['LEARN','CMS']);
const role = z.enum(['ACADEMY_LEARNER','ACADEMY_ADMIN']);
const id = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const random = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const startInput = z.object({purpose, returnTo:z.string().max(512).optional(),consent:z.boolean()}).strict();
const callbackInput = z.object({state:random,binding:random,code:z.string().min(1).max(2048)}).strict();
const staffInput = z.object({purpose,returnTo:z.string().max(512).optional()}).strict();
const slug=z.string().min(1).max(96).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const expected=z.object({draftRevisionId:keySchema,editVersion:z.number().int().positive()}).strict();
const released=z.object({publishedRevisionId:keySchema}).strict();
const lessonCommand=z.object({lessonId:keySchema,revisionId:keySchema}).strict();

function fail(res:Response,error:unknown){
  if(error instanceof AcademyError)return res.status(error.status).json({success:false,code:error.code,message:error.message});
  if(error instanceof multer.MulterError)return res.status(error.code==='LIMIT_FILE_SIZE'?413:422).json({success:false,code:'MEDIA_INVALID',message:'Upload melebihi batas atau format tidak sesuai'});
  if(error instanceof AppError)return res.status(error.statusCode).json({success:false,code:'MEDIA_INVALID',message:'Media tidak valid atau tidak tersedia'});
  if(error instanceof z.ZodError)return res.status(422).json({success:false,code:'VALIDATION',message:'Data permintaan tidak valid'});
  if(typeof error==='object'&&error!==null&&['P2002','P2034'].includes(String((error as {code?:unknown}).code)))return res.status(409).json({success:false,code:'CONFLICT',message:'Data berubah. Silakan ulangi.'});
  // Avoid logging raw provider/DB exceptions containing identifiers or tokens.
  console.warn('Academy handler failed');
  return res.status(503).json({success:false,code:'ACADEMY_UNAVAILABLE',message:'Academy sementara tidak tersedia'});
}
const wrap = (handler:(req:AcademyRequest & AuthRequest,res:Response)=>Promise<unknown>):RequestHandler => (req,res)=>{void handler(req,res).catch(error=>fail(res,error));};

export function createAcademyRouter(exchange?:GoogleExchange, loginMax=30){
  const router=Router();
  router.use(requireAcademyBff); // closed by default; no direct browser session issuance
  const loginLimit=rateLimit({windowMs:60_000,max:loginMax,standardHeaders:true,legacyHeaders:false,handler:(_req,res)=>res.status(429).json({success:false,code:'RATE_LIMIT',message:'Terlalu banyak permintaan login'})});

  router.post('/auth/google/start',loginLimit,wrap(async(req,res)=>{
    const input=startInput.parse(req.body);
    return res.json({success:true,data:await startGoogleLogin(input)});
  }));
  router.post('/auth/google/callback',loginLimit,wrap(async(req,res)=>{
    const input=callbackInput.parse(req.body);
    return res.json({success:true,data:await completeGoogleLogin(input,exchange)});
  }));
  router.post('/session/staff',loginLimit,authenticateStaff,wrap(async(req,res)=>{
    const input=staffInput.parse(req.body);
    const data=await prisma.$transaction(tx=>issueSession(tx,req.user!.id,input.purpose,'STAFF_JWT',req.staffExpiresAt));
    return res.json({success:true,data:{...data,returnTo:safeReturnTo(input.returnTo,input.purpose)}});
  }));
  router.get('/me',authenticateAcademy,wrap(async(req,res)=>{
    const a=req.academy!;
    return res.json({success:true,data:{id:a.id,name:a.name,email:a.email,role:a.role,purpose:a.purpose,authMethod:a.authMethod,expiresAt:a.expiresAt}});
  }));
  router.post('/session/logout',wrap(async(req,res)=>{
    const input=z.object({staffOnly:z.boolean().optional()}).strict().parse(req.body??{});
    return res.json({success:true,data:await revokeSession(readAcademyToken(req),input.staffOnly===true)});
  }));
  router.get('/me/courses',authenticateAcademy,requireAcademyLearn,wrap(async(req,res)=>res.json({success:true,data:await ownEnrollments(req.academy!.id)})));
  const exportLimit = rateLimit({
    windowMs: 60_000, max: 10, standardHeaders: true, legacyHeaders: false,
    keyGenerator: req => (req as AcademyRequest).academy?.id ?? 'unknown',
  });
  router.get('/me/export', authenticateAcademy, requireAcademyLearn, exportLimit, wrap(async (req, res) => {
    return res.json({ success: true, data: await ownAcademyExport(req.academy!) });
  }));
  router.get('/me/enrollments/:id',authenticateAcademy,requireAcademyLearn,wrap(async(req,res)=>res.json({success:true,data:await ownEnrollment(req.academy!.id,id.parse(req.params.id))})));
  router.get('/cms/access',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:{role:req.academy!.role,canPublish:canPublish(req.academy!.role),scope:req.academy!.role==='PUBLIKASI_WRITER'?'OWN':'ALL'}})));
  router.get('/cms/courses/:id/access',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>{
    const actor=req.academy!;
    const course=await prisma.academyCourse.findUnique({where:{id:id.parse(req.params.id)},select:{id:true,ownerId:true}});
    if(!course||!canEditOwn(actor.role,actor.id,course.ownerId))throw new AcademyError(404,'COURSE_NOT_FOUND','Kursus tidak ditemukan');
    return res.json({success:true,data:{id:course.id,canPublish:canPublish(actor.role)}});
  }));
  // Public data is limited to active released metadata/outline. Foundation BFF
  // gate stays disabled until staging is configured; no learner session needed.
  router.get('/catalog',wrap(async(_req,res)=>res.json({success:true,data:await catalog()})));
  router.get('/courses/:slug', wrap(async (req, res) => {
    const course = await publicDetail(slug.parse(req.params.slug));
    return res.json({ success: true, data: { ...course, series: await publicCourseSeries(course.id) } });
  }));
  router.get('/series', wrap(async (_req, res) => res.json({ success: true, data: await publicSeriesList() })));
  router.get('/series/:slug', wrap(async (req, res) => res.json({
    success: true, data: await publicSeries(slug.parse(req.params.slug)),
  })));

  const cmsSeries = Router();
  cmsSeries.use(authenticateAcademy, requireAcademyCms);
  cmsSeries.get('/', wrap(async (req, res) => res.json({ success: true, data: await listSeriesCms(req.academy!) })));
  cmsSeries.post('/', wrap(async (req, res) => {
    const input = z.object({ title: z.string().trim().min(1).max(160), slug: slug.optional() }).strict().parse(req.body);
    return res.status(201).json({ success: true, data: await createSeries(req.academy!, input.title, input.slug) });
  }));
  cmsSeries.get('/choices', wrap(async (req, res) => {
    const input = z.object({ query: z.string().trim().max(160).default(''), after: id.optional() }).parse(req.query);
    return res.json({ success: true, data: await seriesCourseChoices(req.academy!, input.query, input.after) });
  }));
  cmsSeries.get('/:id/draft', wrap(async (req, res) => res.json({
    success: true, data: await seriesWorkspace(req.academy!, id.parse(req.params.id)),
  })));
  cmsSeries.put('/:id/draft', wrap(async (req, res) => {
    const { draftRevisionId, editVersion, content } = expected.extend({ content: seriesDraftSchema }).parse(req.body);
    const data = await saveSeries(req.academy!, id.parse(req.params.id), { draftRevisionId, editVersion }, content);
    return res.json({ success: true, data });
  }));
  cmsSeries.get('/:id/preview', wrap(async (req, res) => {
    const version = expected.extend({ editVersion: z.coerce.number().int().positive() }).parse(req.query);
    return res.json({ success: true, data: await previewSeries(req.academy!, id.parse(req.params.id), version) });
  }));
  for (const action of ['submit-review', 'return', 'publish'] as const) {
    cmsSeries.post(`/:id/${action}`, wrap(async (req, res) => {
      const input = action === 'return'
        ? expected.extend({ note: z.string().trim().min(1).max(1000) }).parse(req.body)
        : expected.parse(req.body);
      const note = 'note' in input ? String(input.note) : undefined;
      const data = await transitionSeries(req.academy!, id.parse(req.params.id), input, action, note);
      return res.json({ success: true, data });
    }));
  }
  cmsSeries.post('/:id/revise', wrap(async (req, res) => res.json({
    success: true, data: await reviseSeries(req.academy!, id.parse(req.params.id), released.parse(req.body).publishedRevisionId),
  })));
  cmsSeries.post('/:id/unpublish', wrap(async (req, res) => res.json({
    success: true, data: await unpublishSeries(req.academy!, id.parse(req.params.id), released.parse(req.body).publishedRevisionId),
  })));
  router.use('/cms/series', cmsSeries);

  router.get('/cms/courses',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:await listCms(req.academy!)})));
  router.post('/cms/courses',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>{
    const input=z.object({title:z.string().trim().min(1).max(160),slug:slug.optional()}).strict().parse(req.body);
    return res.status(201).json({success:true,data:await createCourse(req.academy!,input.title,input.slug)});
  }));
  router.get('/cms/courses/:id/draft',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:await getWorkspace(req.academy!,id.parse(req.params.id))})));
  router.put('/cms/courses/:id/draft',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>{
    const input=expected.extend({content:z.unknown()}).strict().parse(req.body);
    return res.json({success:true,data:await saveDraft(req.academy!,id.parse(req.params.id),{draftRevisionId:input.draftRevisionId,editVersion:input.editVersion},input.content)});
  }));
  router.post('/cms/courses/:id/revise',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:await beginRevision(req.academy!,id.parse(req.params.id),released.parse(req.body).publishedRevisionId)})));
  router.post('/cms/courses/:id/submit-review',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:await transition(req.academy!,id.parse(req.params.id),expected.parse(req.body),'submit-review')})));
  router.post('/cms/courses/:id/return',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>{
    const input=expected.extend({note:z.string().trim().min(1).max(1000)}).strict().parse(req.body);
    return res.json({success:true,data:await transition(req.academy!,id.parse(req.params.id),{draftRevisionId:input.draftRevisionId,editVersion:input.editVersion},'return',input.note)});
  }));
  router.post('/cms/courses/:id/publish',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:await transition(req.academy!,id.parse(req.params.id),expected.parse(req.body),'publish')})));
  router.post('/cms/courses/:id/unpublish',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:await unpublishCourse(req.academy!,id.parse(req.params.id),released.parse(req.body).publishedRevisionId)})));
  router.get('/cms/courses/:id/preview',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:await previewCourse(req.academy!,id.parse(req.params.id),keySchema.parse(req.query.revisionId))})));

  router.post('/courses/:id/enroll',authenticateAcademy,requireAcademyLearn,wrap(async(req,res)=>{z.object({}).strict().parse(req.body);return res.json({success:true,data:await enrollCourse(req.academy!,id.parse(req.params.id))});}));
  router.get('/learn/:courseId/lessons/:lessonId',authenticateAcademy,requireAcademyLearn,wrap(async(req,res)=>res.json({success:true,data:await getLesson(req.academy!,id.parse(req.params.courseId),id.parse(req.params.lessonId))})));
  router.put('/me/courses/:id/resume',authenticateAcademy,requireAcademyLearn,wrap(async(req,res)=>{
    const input=lessonCommand.parse(req.body);return res.json({success:true,data:await updateProgress(req.academy!,id.parse(req.params.id),input.lessonId,input.revisionId,false)});
  }));
  router.post('/learn/:courseId/lessons/:lessonId/complete',authenticateAcademy,requireAcademyLearn,wrap(async(req,res)=>{
    const input=z.object({revisionId:keySchema}).strict().parse(req.body);return res.json({success:true,data:await updateProgress(req.academy!,id.parse(req.params.courseId),id.parse(req.params.lessonId),input.revisionId,true)});
  }));
  const quizLimit=rateLimit({windowMs:60_000,max:40,keyGenerator:req=>(req as AcademyRequest).academy?.id||'anonymous',standardHeaders:true,legacyHeaders:false,handler:(_req,res)=>res.status(429).json({success:false,code:'RATE_LIMIT'})});
  const uploadLimit=rateLimit({windowMs:60_000,max:12,keyGenerator:req=>(req as AcademyRequest).academy?.id||'anonymous',standardHeaders:true,legacyHeaders:false,handler:(_req,res)=>res.status(429).json({success:false,code:'RATE_LIMIT'})});
  router.post('/learn/:courseId/lessons/:lessonId/quizzes/:blockId/submit',authenticateAcademy,requireAcademyLearn,quizLimit,wrap(async(req,res)=>res.json({success:true,data:await submitQuiz(req.academy!,id.parse(req.params.courseId),id.parse(req.params.lessonId),id.parse(req.params.blockId),quizInput.parse(req.body))})));
  router.post('/cms/courses/:id/preview/:lessonId/quizzes/:blockId/submit',authenticateAcademy,requireAcademyCms,quizLimit,wrap(async(req,res)=>res.json({success:true,data:await previewQuiz(req.academy!,id.parse(req.params.id),id.parse(req.params.lessonId),id.parse(req.params.blockId),quizInput.parse(req.body))})));
  router.get('/cms/courses/:id/media',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>res.json({success:true,data:await listMedia(req.academy!,id.parse(req.params.id))})));
  router.post('/cms/courses/:id/media/:kind',authenticateAcademy,requireAcademyCms,uploadLimit,wrap(async(req,res)=>{
    const courseId=id.parse(req.params.id),kind=z.enum(['COVER','DOWNLOAD']).parse(req.params.kind);
    await uploadAccess(req.academy!,courseId);
    if(storageProvider()!=='r2')throw new AcademyError(503,'MEDIA_INVALID','R2 Academy belum tersedia');
    const upload=multer({storage:r2MulterStorage(kind==='COVER'?'academy/covers':'academy/downloads'),limits:{fileSize:(kind==='COVER'?5:20)*1024*1024,files:1,fields:0,parts:2},fileFilter:(_req,file,cb)=>{
      if((kind==='COVER'?['image/jpeg','image/png','image/webp']:['application/pdf']).includes(file.mimetype))cb(null,true);else cb(new AppError('Format tidak didukung',422));
    }}).single('file');
    await new Promise<void>((resolve,reject)=>upload(req,res,err=>err?reject(err):resolve()));
    if(!req.file)throw new AcademyError(422,'MEDIA_INVALID','Pilih satu file');
    let data;try{data=await registerMedia(req.academy!,courseId,{kind,privateRef:req.file.path,mimeType:req.file.mimetype,sizeBytes:req.file.size,title:req.file.originalname.slice(0,160),alt:''});}
    catch(error){await removeR2Upload(req.file.filename).catch(()=>console.warn('Academy media cleanup failed'));throw error;}
    return res.status(201).json({success:true,data});
  }));
  async function signed(ref:string,kind:'COVER'|'DOWNLOAD'){
    if(!ref.startsWith('r2://private/academy/'))throw new AcademyError(404,'MEDIA_INVALID','Media tidak tersedia');
    const url=await authorizedMediaUrl(ref,[kind==='COVER'?'academy/covers':'academy/downloads']);
    return {url};
  }
  router.get('/learn/:courseId/lessons/:lessonId/media/:id/link',authenticateAcademy,requireAcademyLearn,wrap(async(req,res)=>res.json({success:true,data:await signed(await learnerMedia(req.academy!,id.parse(req.params.courseId),id.parse(req.params.lessonId),id.parse(req.params.id)),'DOWNLOAD')})));
  router.get('/cms/courses/:id/media/:mediaId/preview',authenticateAcademy,requireAcademyCms,wrap(async(req,res)=>{const m=await previewMedia(req.academy!,id.parse(req.params.id),id.parse(req.params.mediaId),keySchema.parse(req.query.revisionId));return res.json({success:true,data:await signed(m.ref,m.kind)});}));
  router.get('/public/cover/:id',wrap(async(req,res)=>res.json({success:true,data:await signed(await publicCover(id.parse(req.params.id)),'COVER')})));
  // Dedicated leadership-only account list/grant, not legacy /api/users and
  // never Google registration. No bulk promotion or automatic role mapping.
  router.get('/staff/participants',authenticateStaff,requireAdmin,wrap(async(req,res)=>{
    const query=z.string().trim().max(80).optional().parse(req.query.query);
    const data=await prisma.user.findMany({where:{role:{in:['ACADEMY_LEARNER','ACADEMY_ADMIN']},...(query?{OR:[{email:{contains:query,mode:'insensitive'}},{name:{contains:query,mode:'insensitive'}}]}:{})},
      select:{id:true,name:true,email:true,role:true,isActive:true},orderBy:{name:'asc'},take:50});
    return res.json({success:true,data});
  }));
  router.put('/staff/participants/:id/role',authenticateStaff,requireAdmin,wrap(async(req,res)=>{
    const input=z.object({expectedRole:role,role}).strict().parse(req.body);
    const data=await changeAcademyRole(req.user!.id,id.parse(req.params.id),input.expectedRole,input.role);
    return res.json({success:true,data});
  }));
  return router;
}

export default createAcademyRouter();
