import 'server-only';

export const ACADEMY_COOKIE='__Host-manara_academy';
export const ACADEMY_OAUTH_COOKIE='__Host-manara_academy_oauth';
export type Purpose='LEARN'|'CMS';
export type AcademyMember={id:string;name:string;email:string;role:string;purpose:Purpose;authMethod:'GOOGLE'|'STAFF_JWT';expiresAt:string};
export const opaqueToken=(value:unknown):value is string=>typeof value==='string'&&/^ma1_[A-Za-z0-9_-]{43}$/.test(value);
export const oauthBinding=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{43}$/.test(value);
export function safeAcademyPath(value:unknown,purpose:Purpose){
  const fallback=purpose==='CMS'?'/academy/cms':'/academy/saya';
  if(typeof value!=='string'||value.length>512||!/^\/academy(?:\/[A-Za-z0-9_-]+)*\/?$/.test(value))return fallback;
  const cms=value==='/academy/cms'||value.startsWith('/academy/cms/');
  return (purpose==='CMS')!==cms||value.startsWith('/academy/masuk')?fallback:value;
}

function settings(){
  try{
    if(process.env.ACADEMY_AUTH_ENABLED!=='true')return null;
    const key=process.env.ACADEMY_BFF_SECRET;
    const site=new URL(process.env.ACADEMY_SITE_ORIGIN||'');
    const api=new URL(process.env.ACADEMY_BACKEND_URL||'');
    const secureApi=api.protocol==='https:'||(api.protocol==='http:'&&['backend','localhost','127.0.0.1','[::1]'].includes(api.hostname));
    if(!key||key.length<32||site.protocol!=='https:'||site.origin!==site.href.replace(/\/$/,'')||site.username||site.password||
        !secureApi||api.username||api.password||api.search||api.hash||!api.pathname.replace(/\/$/,'').endsWith('/api'))return null;
    return {key,siteOrigin:site.origin,api:api.href.replace(/\/$/,'')};
  }catch{return null;}
}
export const academySiteOrigin=()=>settings()?.siteOrigin??null;
export const academyConfigured=()=>!!settings();
export function academySameOrigin(request:Request){const site=academySiteOrigin();return !!site&&request.headers.get('origin')===site;}

type BackendOptions={method?:'GET'|'POST'|'PUT';session?:string|null;staffAuthorization?:string|null;body?:unknown;form?:FormData;query?:string};
export type AcademyResult={status:number;success:boolean;data?:any;code?:string;message?:string};
// A server-to-server-only helper. No hardcoded production fallback; a secret
// can go only to the explicitly configured Academy backend, without redirects.
export async function academyBackend(path:string,options:BackendOptions={}):Promise<AcademyResult>{
  const cfg=settings();if(!cfg)return {status:503,success:false,code:'ACADEMY_UNAVAILABLE'};
  if(!/^\/[A-Za-z0-9_/-]+$/.test(path)||path.includes('//'))return {status:400,success:false};
  const auth=options.staffAuthorization;
  if(auth&&!/^Bearer [^\s]+$/i.test(auth))return {status:401,success:false};
  try{
    const response=await fetch(`${cfg.api}/academy${path}${options.query||''}`,{
      method:options.method||'GET',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(options.form?90_000:20_000),
      headers:{'X-Manara-Academy-BFF':cfg.key,Accept:'application/json',...(auth?{Authorization:auth}:opaqueToken(options.session)?{Authorization:`Academy ${options.session}`}:{ }),
        ...(options.body!==undefined?{'Content-Type':'application/json'}:{})},
      ...(options.form?{body:options.form}:options.body!==undefined?{body:JSON.stringify(options.body)}:{}),
    });
    const json=await response.json();
    return {status:response.status,success:response.ok&&json?.success===true,data:response.ok?json?.data:undefined,code:typeof json?.code==='string'?json.code:undefined};
  }catch{return {status:503,success:false,code:'ACADEMY_UNAVAILABLE'};}
}

export function memberDto(value:any):AcademyMember|null{
  if(!value||typeof value.id!=='string'||typeof value.name!=='string'||typeof value.email!=='string'||typeof value.role!=='string'||!['LEARN','CMS'].includes(value.purpose)||!['GOOGLE','STAFF_JWT'].includes(value.authMethod)||typeof value.expiresAt!=='string')return null;
  return {id:value.id,name:value.name,email:value.email,role:value.role,purpose:value.purpose,authMethod:value.authMethod,expiresAt:value.expiresAt};
}

export async function academyPageMember(token:string|undefined,purpose:Purpose){
  if(!academyConfigured())return {status:503,member:null};
  if(!opaqueToken(token))return {status:401,member:null};
  const result=await academyBackend('/me',{session:token});
  const member=result.success?memberDto(result.data):null;
  if(!member)return {status:result.success?503:result.status,member:null};
  if(member.purpose!==purpose)return {status:403,member:null};
  return {status:200,member};
}
