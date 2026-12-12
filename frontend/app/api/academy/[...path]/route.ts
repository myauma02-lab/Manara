import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import { academyBackend, academyConfigured, academySameOrigin, academySiteOrigin, ACADEMY_COOKIE, ACADEMY_OAUTH_COOKIE, opaqueToken, oauthBinding, safeAcademyPath, memberDto, type AcademyResult, type Purpose } from '../../../../lib/server/academy';
import { boundedBody, privateHeaders, RequestLimitError, requestBudget } from '../../../../lib/server/requestLimits';
import { cardDto, publicCourseDto, cmsRowDto, workspaceDto, previewDto, progressDto, playerDto, enrollmentDto, attemptDto, mediaDto } from '../../../../lib/academy/contracts';
import { seriesCardDto, seriesChoicesDto, seriesDetailDto, seriesPreviewDto, seriesRowDto, seriesWorkspaceDto } from '../../../../lib/academy/series';
import { progressExportDto } from '../../../../lib/academy/export';

export const runtime='nodejs';
export const dynamic='force-dynamic';
type Context={params:Promise<{path:string[]}>};
const uploadBudget=requestBudget(36,2,12);
const cookieOptions={httpOnly:true,secure:true,sameSite:'lax' as const,path:'/'};
const json=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:privateHeaders});
const denied=(status:number,code='ACADEMY_UNAVAILABLE')=>json({success:false,code,message:status===401?'Silakan masuk ke Academy':status===403?'Akses ditolak':status===409?'Data berubah atau email sudah memiliki akun':status===422?'Data permintaan tidak valid':status===429?'Terlalu banyak permintaan':status===404?'Data tidak ditemukan':'Academy sementara tidak tersedia'},status);
const safeCodes=new Set(['SESSION_REQUIRED','ROLE_DENIED','REGISTRATION_CLOSED','ACCOUNT_CONFLICT','ACCOUNT_DISABLED','OAUTH_STATE_INVALID','GOOGLE_IDENTITY_INVALID','ROLE_CONFLICT','SESSION_EXPIRED','COURSE_NOT_FOUND','ENROLLMENT_NOT_FOUND','RATE_LIMIT','VALIDATION','CMS_REQUIRED','LEARN_REQUIRED','STALE_REVISION','CONFLICT','STATE_CONFLICT','SLUG_TAKEN','SLUG_INVALID','INVALID_CONTENT_ID','RELEASE_INVALID','NO_DRAFT','PUBLISH_DENIED','CONTENT_UNSUPPORTED','LESSON_INCOMPLETE','BODY_LIMIT','QUIZ_INVALID','QUIZ_CONFLICT','MEDIA_INVALID']);
const explanations:Record<string,string>={STALE_REVISION:'Versi sudah berubah. Muat ulang sebelum melanjutkan.',CONFLICT:'Ada perubahan bersamaan. Muat ulang dan coba lagi.',STATE_CONFLICT:'Status draf tidak sesuai tindakan ini.',SLUG_TAKEN:'Slug sudah dipakai. Gunakan slug lain.',SLUG_INVALID:'Slug hanya boleh huruf kecil, angka dan tanda hubung.',RELEASE_INVALID:'Lengkapi ringkasan, tujuan belajar, judul modul/pelajaran, minimal satu pelajaran wajib, seluruh blok, sumber, video, media serta kunci dan pembahasan kuis.',INVALID_CONTENT_ID:'Struktur pelajaran tidak valid. Muat ulang draf.',NO_DRAFT:'Buat revisi terlebih dahulu.',PUBLISH_DENIED:'Izin penerbitan Academy diperlukan.',CONTENT_UNSUPPORTED:'Konten perlu diperiksa oleh editor.',LESSON_INCOMPLETE:'Kirim semua kuis wajib sebelum menandai selesai.',QUIZ_INVALID:'Pilih satu jawaban untuk setiap pertanyaan.',QUIZ_CONFLICT:'Jawaban kuis sudah dikirim. Muat ulang untuk melihat hasil.',MEDIA_INVALID:'Media tidak valid atau tidak tersedia. Gunakan cover JPEG/PNG/WebP 3:2 maksimal 5 MiB atau PDF maksimal 20 MiB.',BODY_LIMIT:'Ukuran draf melebihi 2 MiB.'};
const seriesErrors: Record<string, string> = {
  SERIES_NOT_FOUND: 'Seri belum tersedia.',
  SERIES_EDITOR_REQUIRED: 'Izin Editor Academy diperlukan untuk mengelola seri.',
  SERIES_INVALID: 'Periksa ringkasan, tujuan, referensi kursus yang unik, dan maksimal satu kursus sintesis.',
  SERIES_COURSE_UNAVAILABLE: 'Gunakan kursus yang terbit aktif. Periksa kembali susunan seri.',
};
for (const code of Object.keys(seriesErrors)) safeCodes.add(code);
Object.assign(explanations, seriesErrors);
function fail(result:AcademyResult){const status=result.status>=400&&result.status<=599?result.status:503,code=result.code&&safeCodes.has(result.code)?result.code:'ACADEMY_UNAVAILABLE';return explanations[code]?json({success:false,code,message:explanations[code]},status):denied(status,code);}
function clearCookie(response:NextResponse,name:string){response.cookies.set(name,'',{...cookieOptions,maxAge:0});return response;}
function sessionResponse(result:AcademyResult){
  if(!result.success)return fail(result);
  const data=result.data, expiry=Date.parse(data?.expiresAt||'');
  if(!opaqueToken(data?.token)||!['LEARN','CMS'].includes(data?.purpose)||!Number.isFinite(expiry)||expiry<=Date.now()||expiry>Date.now()+7*86400000+60000)return denied(503);
  const response=json({success:true,data:{returnTo:safeAcademyPath(data.returnTo,data.purpose)}});
  response.cookies.set(ACADEMY_COOKIE,data.token,{...cookieOptions,expires:new Date(expiry)});
  return response;
}
function redirectLocal(path:string){const origin=academySiteOrigin();if(!origin)return denied(503);return NextResponse.redirect(new URL(path,origin),{status:303,headers:{...privateHeaders,'Referrer-Policy':'no-referrer'}});}
function callbackError(code?:string){const query=code==='ACCOUNT_CONFLICT'?'account':code==='REGISTRATION_CLOSED'?'closed':'oauth';return clearCookie(redirectLocal(`/academy/masuk?error=${query}`),ACADEMY_OAUTH_COOKIE);}
function project(result:AcademyResult,dto:(data:any)=>any){if(!result.success)return fail(result);try{return json({success:true,data:dto(result.data)},result.status);}catch{return denied(503);}}
async function process(request:NextRequest,context:Context){
  if(!academyConfigured())return denied(503);
  const {path:segments}=await context.params;
  const path=segments.join('/'); const method=request.method;
  const token=request.cookies.get(ACADEMY_COOKIE)?.value;
  const staffAuthorization=request.headers.get('authorization');
  if(method!=='GET'&&!academySameOrigin(request))return denied(403,'ORIGIN_DENIED');
  const upload=path.match(/^cms\/courses\/([A-Za-z0-9_-]{1,128})\/media\/(COVER|DOWNLOAD)$/);
  if(method==='POST'&&upload){
    if(!opaqueToken(token))return denied(401,'SESSION_REQUIRED');
    const access=await academyBackend('/cms/courses/'+upload[1]+'/access',{session:token});if(!access.success)return fail(access);
    const release=uploadBudget(createHash("sha256").update(token).digest("hex"));if(!release)return denied(429,'RATE_LIMIT');
    try{
      const ct=request.headers.get('content-type')||'';if(!/^multipart\/form-data;\s*boundary=/i.test(ct))return denied(415,'FORMAT_INVALID');
      const max=(upload[2]==='COVER'?5:20)*1024*1024;
      const bytes=await boundedBody(request,max+16*1024,60_000);
      const form=await new Response(new Uint8Array(bytes),{headers:{'Content-Type':ct}}).formData();
      const files=form.getAll('file'),file=files[0];
      if([...form.keys()].length!==1||files.length!==1||!(file instanceof File)||!file.size)return denied(422,'MEDIA_INVALID');
      if(file.size>max)return denied(413,'MEDIA_INVALID');
      const safeForm=new FormData();safeForm.append('file',file,file.name);
      return project(await academyBackend('/'+path,{session:token,method:'POST',form:safeForm}),mediaDto);
    }catch(error){return denied(error instanceof RequestLimitError?error.status:422,'MEDIA_INVALID');}finally{release();}
  }
  let body:unknown;
  if(method==='POST'||method==='PUT'){
    try{
      if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))return denied(415,'FORMAT_INVALID');
      const limit=method==='PUT'&&/^cms\/courses\/[A-Za-z0-9_-]{1,128}\/draft$/.test(path)?2*1024*1024+32*1024:16*1024;
      body=JSON.parse(new TextDecoder().decode(await boundedBody(request,limit)));
    }catch(error){return denied(error instanceof RequestLimitError?error.status:400,'REQUEST_INVALID');}
  }
  // Strict route allowlist, not a generic proxy. No arbitrary backend path,
  // method, query/header forwarding or delivery of session tokens to JS.
  if(method==='POST'&&path==='auth/google/start'){
    const input=body as any;
    const purpose:Purpose=input?.purpose==='CMS'?'CMS':'LEARN';
    if(typeof input?.consent!=='boolean')return denied(422,'VALIDATION');
    const result=await academyBackend('/auth/google/start',{method:'POST',body:{purpose,returnTo:safeAcademyPath(input.returnTo,purpose),consent:input.consent}});
    if(!result.success)return fail(result);
    try{
      const url=new URL(result.data?.authorizationUrl);
      if(url.origin!=='https://accounts.google.com'||url.pathname!=='/o/oauth2/v2/auth'||!oauthBinding(result.data?.binding)||result.data?.expiresIn!==600)return denied(503);
      const response=json({success:true,data:{authorizationUrl:url.href}});
      response.cookies.set(ACADEMY_OAUTH_COOKIE,result.data.binding,{...cookieOptions,maxAge:600});return response;
    }catch{return denied(503);}
  }
  if(method==='GET'&&path==='auth/google/callback'){
    const binding=request.cookies.get(ACADEMY_OAUTH_COOKIE)?.value;
    const state=request.nextUrl.searchParams.get('state'),code=request.nextUrl.searchParams.get('code');
    if(!oauthBinding(binding)||!oauthBinding(state)||!code||code.length>2048||request.nextUrl.searchParams.has('error'))return callbackError();
    const result=await academyBackend('/auth/google/callback',{method:'POST',body:{state,binding,code}});
    if(!result.success)return callbackError(result.code);
    const session=sessionResponse(result);if(session.status!==200)return callbackError();
    // Do not return the backend credential in response body or redirect query.
    if(opaqueToken(token)&&token!==result.data.token)await academyBackend('/session/logout',{method:'POST',session:token,body:{}});
    const response=clearCookie(redirectLocal(safeAcademyPath(result.data.returnTo,result.data.purpose)),ACADEMY_OAUTH_COOKIE);
    const issued=session.cookies.get(ACADEMY_COOKIE);if(!issued)return callbackError();
    response.cookies.set(issued);return response;
  }
  if(method==='POST'&&path==='session/staff'){
    if(!staffAuthorization)return denied(401,'SESSION_REQUIRED');
    const input=body as any;const purpose:Purpose=input?.purpose==='CMS'?'CMS':'LEARN';
    const result=await academyBackend('/session/staff',{method:'POST',staffAuthorization,body:{purpose,returnTo:safeAcademyPath(input?.returnTo,purpose)}});
    const response=sessionResponse(result);
    if(response.status===200&&opaqueToken(token)&&token!==result.data.token)await academyBackend('/session/logout',{method:'POST',session:token,body:{}});
    return response;
  }
  if(method==='POST'&&path==='session/logout'){
    if(!opaqueToken(token))return clearCookie(json({success:true}),ACADEMY_COOKIE);
    const staffOnly=(body as any)?.staffOnly===true;
    const result=await academyBackend('/session/logout',{method:'POST',session:token,body:{staffOnly}});
    if(!result.success)return fail(result); // retry; don't claim that a failed revoke succeeded
    const response=json({success:true});return result.data?.clear===true?clearCookie(response,ACADEMY_COOKIE):response;
  }
  if(method==='GET'&&path==='staff/participants'){
    if(!staffAuthorization)return denied(401,'SESSION_REQUIRED');
    const q=request.nextUrl.searchParams.get('query')||'';if(q.length>80)return denied(422,'VALIDATION');
    const result=await academyBackend('/staff/participants',{staffAuthorization,query:q?`?${new URLSearchParams({query:q})}`:''});
    return result.success&&Array.isArray(result.data)?json({success:true,data:result.data.map((p:any)=>({id:p.id,name:p.name,email:p.email,role:p.role,isActive:p.isActive}))}):fail(result);
  }
  const rolePath=path.match(/^staff\/participants\/([A-Za-z0-9_-]{1,128})\/role$/);
  if(method==='PUT'&&rolePath){
    if(!staffAuthorization)return denied(401,'SESSION_REQUIRED');
    const input=body as any;const result=await academyBackend(`/staff/participants/${rolePath[1]}/role`,{method:'PUT',staffAuthorization,body:{expectedRole:input?.expectedRole,role:input?.role}});
    return result.success?json({success:true,data:{id:result.data.id,role:result.data.role}}):fail(result);
  }
  // Public catalogue and details cannot receive a session or draft selector.
  if(method==='GET'&&path==='catalog')return project(await academyBackend('/catalog'),data=>data.map(cardDto));
  const publicCourse=path.match(/^courses\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if(method==='GET'&&publicCourse&&publicCourse[1].length<=96)return project(await academyBackend(`/courses/${publicCourse[1]}`),publicCourseDto);

  // Only Academy-owned R2 signed URLs may leave the server; no raw refs.
  function mediaRedirect(result:AcademyResult,kind?:"covers"|"downloads"){
    if(!result.success)return fail(result);
    try{const u=new URL(result.data?.url);
      const expires=Number(u.searchParams.get('X-Amz-Expires'));
      if(!Number.isInteger(expires)||expires<1||expires>300||(kind&&u.pathname.split('/').slice(2,4).join('/')!=='academy/'+kind)||u.protocol!=='https:'||!/^([a-f0-9]{32})\.r2\.cloudflarestorage\.com$/i.test(u.hostname)||u.port||u.username||u.password||!/^\/[^/]+\/academy\/(covers|downloads)\//.test(u.pathname)||!u.searchParams.has('X-Amz-Signature')||Number(u.searchParams.get('X-Amz-Expires'))<=0||Number(u.searchParams.get('X-Amz-Expires'))>300)return denied(503);
      return NextResponse.redirect(u,{status:302,headers:{...privateHeaders,'Referrer-Policy':'no-referrer'}});
    }catch{return denied(503);}
  }
  const publicCover=path.match(/^public\/cover\/[A-Za-z0-9_-]{1,128}$/);
  if(method==='GET'&&publicCover)return mediaRedirect(await academyBackend('/'+path),'covers');
  const quiz=path.match(/^(?:learn\/[A-Za-z0-9_-]{1,128}\/lessons|cms\/courses\/[A-Za-z0-9_-]{1,128}\/preview)\/[A-Za-z0-9_-]{1,128}\/quizzes\/[A-Za-z0-9_-]{1,128}\/submit$/);
  const mediaList=path.match(/^cms\/courses\/[A-Za-z0-9_-]{1,128}\/media$/);
  const learnerFile=path.match(/^learn\/[A-Za-z0-9_-]{1,128}\/lessons\/[A-Za-z0-9_-]{1,128}\/media\/[A-Za-z0-9_-]{1,128}\/link$/);
  const draftFile=path.match(/^cms\/courses\/[A-Za-z0-9_-]{1,128}\/media\/[A-Za-z0-9_-]{1,128}\/preview$/);
  if(quiz||mediaList||learnerFile||draftFile){
    if(!opaqueToken(token))return denied(401,'SESSION_REQUIRED');
    if(quiz&&method==='POST'){
      const i=body as any;
      return project(await academyBackend('/'+path,{method:'POST',session:token,body:{revisionId:i?.revisionId,assessmentVersion:i?.assessmentVersion,requestId:i?.requestId,answers:Array.isArray(i?.answers)?i.answers.map((a:any)=>({questionId:a?.questionId,optionId:a?.optionId})):undefined}}),attemptDto);
    }
    if(mediaList&&method==='GET')return project(await academyBackend('/'+path,{session:token}),d=>d.map(mediaDto));
    if(learnerFile&&method==='GET')return mediaRedirect(await academyBackend('/'+path,{session:token}),'downloads');
    if(draftFile&&method==='GET'){const revisionId=request.nextUrl.searchParams.get('revisionId')||'';if(!/^[A-Za-z0-9_-]{1,128}$/.test(revisionId))return denied(422,'VALIDATION');return mediaRedirect(await academyBackend('/'+path,{session:token,query:'?'+new URLSearchParams({revisionId})}));}
    return denied(404,'NOT_FOUND');
  }
  // MA-02 explicit allowlist; mutations already require an exact Origin.
  if (method === 'GET' && path === 'series') {
    return project(await academyBackend('/series'), data => data.map(seriesCardDto));
  }
  const publicSeries = path.match(/^series\/([a-z0-9]+(?:-[a-z0-9]+)*)$/);
  if (method === 'GET' && publicSeries && publicSeries[1].length <= 96) {
    return project(await academyBackend('/series/' + publicSeries[1]), seriesDetailDto);
  }
  const seriesPath = path.match(/^cms\/series\/([A-Za-z0-9_-]{1,128})\/(draft|preview|revise|submit-review|return|publish|unpublish)$/);
  if (path === 'cms/series' || path === 'cms/series/choices' || seriesPath) {
    if (!opaqueToken(token)) return denied(401, 'SESSION_REQUIRED');
    const session = token;
    const input = body as Record<string, unknown> | null;
    if (path === 'cms/series' && method === 'GET') {
      return project(await academyBackend('/cms/series', { session }), data => data.map(seriesRowDto));
    }
    if (path === 'cms/series' && method === 'POST') {
      const payload = { title: input?.title, slug: input?.slug };
      return project(await academyBackend('/cms/series', { session, method: 'POST', body: payload }), seriesWorkspaceDto);
    }
    if (path === 'cms/series/choices' && method === 'GET') {
      const query = request.nextUrl.searchParams.get('query') || '';
      const after = request.nextUrl.searchParams.get('after') || '';
      if (query.length > 160 || (after && !/^[A-Za-z0-9_-]{1,128}$/.test(after))) return denied(422, 'VALIDATION');
      const params = new URLSearchParams({ query, ...(after ? { after } : {}) });
      return project(await academyBackend('/cms/series/choices', { session, query: '?' + params }), seriesChoicesDto);
    }
    if (seriesPath) {
      const [, id, action] = seriesPath;
      const backendPath = '/cms/series/' + id + '/' + action;
      if (method === 'GET' && action === 'draft') {
        return project(await academyBackend(backendPath, { session }), seriesWorkspaceDto);
      }
      if (method === 'GET' && action === 'preview') {
        const draftRevisionId = request.nextUrl.searchParams.get('draftRevisionId') || '';
        const editVersion = request.nextUrl.searchParams.get('editVersion') || '';
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(draftRevisionId) || !/^[1-9]\d{0,9}$/.test(editVersion)) {
          return denied(422, 'VALIDATION');
        }
        const query = '?' + new URLSearchParams({ draftRevisionId, editVersion });
        return project(await academyBackend(backendPath, { session, query }), seriesPreviewDto);
      }
      const expected = { draftRevisionId: input?.draftRevisionId, editVersion: input?.editVersion };
      if (method === 'PUT' && action === 'draft') {
        return project(await academyBackend(backendPath, {
          session, method: 'PUT', body: { ...expected, content: input?.content },
        }), seriesWorkspaceDto);
      }
      if (method === 'POST' && action !== 'draft' && action !== 'preview') {
        const payload = action === 'revise' || action === 'unpublish'
          ? { publishedRevisionId: input?.publishedRevisionId }
          : { ...expected, ...(action === 'return' ? { note: input?.note } : {}) };
        return project(await academyBackend(backendPath, { session, method: 'POST', body: payload }), seriesWorkspaceDto);
      }
    }
    return denied(404, 'NOT_FOUND');
  }

  const cmsCourse=path.match(/^cms\/courses\/([A-Za-z0-9_-]{1,128})\/(draft|revise|submit-review|return|publish|unpublish|preview)$/);
  const enrollmentCommand=path.match(/^courses\/([A-Za-z0-9_-]{1,128})\/enroll$/);
  const resume=path.match(/^me\/courses\/([A-Za-z0-9_-]{1,128})\/resume$/);
  const play=path.match(/^learn\/([A-Za-z0-9_-]{1,128})\/lessons\/([A-Za-z0-9_-]{1,128})(\/complete)?$/);
  if(path==='cms/courses'||cmsCourse||enrollmentCommand||resume||play){
    if(!opaqueToken(token))return denied(401,'SESSION_REQUIRED');
    const input=body as any;
    if(path==='cms/courses'&&method==='GET')return project(await academyBackend('/cms/courses',{session:token}),data=>data.map(cmsRowDto));
    if(path==='cms/courses'&&method==='POST')return project(await academyBackend('/cms/courses',{session:token,method:'POST',body:{title:input?.title,...(input?.slug?{slug:input.slug}:{})}}),workspaceDto);
    if(cmsCourse){const [,courseId,action]=cmsCourse,backendPath=`/cms/courses/${courseId}/${action}`;
      if(action==='draft'&&method==='GET')return project(await academyBackend(backendPath,{session:token}),workspaceDto);
      if(action==='preview'&&method==='GET'){
        const revisionId=request.nextUrl.searchParams.get('revisionId')||'';
        if(!/^[A-Za-z0-9_-]{1,128}$/.test(revisionId))return denied(422,'VALIDATION');
        return project(await academyBackend(backendPath,{session:token,query:`?${new URLSearchParams({revisionId})}`}),previewDto);
      }
      if(action==='draft'&&method==='PUT')return project(await academyBackend(backendPath,{method:'PUT',session:token,body:{draftRevisionId:input?.draftRevisionId,editVersion:input?.editVersion,content:input?.content}}),workspaceDto);
      if(method==='POST'&&['revise','submit-review','return','publish','unpublish'].includes(action)){
        const command=['revise','unpublish'].includes(action)?{publishedRevisionId:input?.publishedRevisionId}:{draftRevisionId:input?.draftRevisionId,editVersion:input?.editVersion,...(action==='return'?{note:input?.note}:{})};
        return project(await academyBackend(backendPath,{method:'POST',session:token,body:command}),workspaceDto);
      }
    }
    if(enrollmentCommand&&method==='POST')return project(await academyBackend(`/courses/${enrollmentCommand[1]}/enroll`,{session:token,method:'POST',body:{}}),d=>({id:d.id,courseId:d.courseId,slug:d.slug,...progressDto(d)}));
    if(resume&&method==='PUT')return project(await academyBackend(`/me/courses/${resume[1]}/resume`,{session:token,method:'PUT',body:{lessonId:input?.lessonId,revisionId:input?.revisionId}}),progressDto);
    if(play&&!play[3]&&method==='GET')return project(await academyBackend(`/learn/${play[1]}/lessons/${play[2]}`,{session:token}),playerDto);
    if(play&&play[3]&&method==='POST')return project(await academyBackend(`/learn/${play[1]}/lessons/${play[2]}/complete`,{session:token,method:'POST',body:{revisionId:input?.revisionId}}),progressDto);
    return denied(404,'NOT_FOUND');
  }
  if(method!=='GET')return denied(404,'NOT_FOUND');
  if(!opaqueToken(token))return denied(401,'SESSION_REQUIRED');
  if(path==='me'){
    const result=await academyBackend('/me',{session:token});const member=result.success?memberDto(result.data):null;
    return member?json({success:true,data:member}):fail(result);
  }
  if(path==='me/courses'){
    const result=await academyBackend('/me/courses',{session:token});return result.success&&Array.isArray(result.data)?json({success:true,data:result.data.map(enrollmentDto)}):fail(result);
  }
  if (path === 'me/export') {
    const result = await academyBackend('/me/export', { session: token });
    if (!result.success) return fail(result);
    try {
      return NextResponse.json(progressExportDto(result.data), {
        headers: { ...privateHeaders, 'Content-Disposition': 'attachment; filename="manara-academy-progres.json"' },
      });
    } catch { return denied(503); }
  }
  const enrollment=path.match(/^me\/enrollments\/([A-Za-z0-9_-]{1,128})$/);
  if(enrollment){const result=await academyBackend(`/me/enrollments/${enrollment[1]}`,{session:token});return result.success?json({success:true,data:enrollmentDto(result.data)}):fail(result);}
  if(path==='cms/access'){
    const result=await academyBackend('/cms/access',{session:token});return result.success?json({success:true,data:{role:result.data.role,scope:result.data.scope,canPublish:result.data.canPublish}}):fail(result);
  }
  const course=path.match(/^cms\/courses\/([A-Za-z0-9_-]{1,128})\/access$/);
  if(course){const result=await academyBackend(`/cms/courses/${course[1]}/access`,{session:token});return result.success?json({success:true,data:{id:result.data.id,canPublish:result.data.canPublish}}):fail(result);}
  return denied(404,'NOT_FOUND');
}
export const GET=process;
export const POST=process;
export const PUT=process;
