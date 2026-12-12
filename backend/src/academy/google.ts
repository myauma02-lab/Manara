import { createHash } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';
import { Prisma } from '@prisma/client';
import { prisma } from '../utils/prisma';
import { googleConfig, fixedEqual, registrationEnabled } from './config';
import { AcademyError, isAcademyRole, safeReturnTo, type Purpose } from './policy';
import { randomSecret, hashSecret, issueSession } from './sessions';

const FLOW_MS = 10 * 60_000;
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
type GoogleSettings = ReturnType<typeof googleConfig>;
export type VerifiedGoogleIdentity = { subject: string; email: string; name: string };
type VerifiedClaims = { iss?: unknown; aud?: unknown; azp?: unknown; sub?: unknown; nonce?: unknown; email?: unknown; email_verified?: unknown; name?: unknown; exp?: unknown; iat?: unknown };
export type GoogleExchange = (settings: GoogleSettings, code: string, verifier: string, nonceHash: string) => Promise<VerifiedGoogleIdentity>;

// Called only on a payload whose signature was checked by Google's library.
// Separately enforce our exact audience, fresh expiry, nonce and verified email.
export function validateGoogleClaims(payload: VerifiedClaims | undefined, clientId: string, nonceHash: string, nowSeconds = Math.floor(Date.now()/1000)): VerifiedGoogleIdentity {
  if (!payload || !['accounts.google.com', 'https://accounts.google.com'].includes(String(payload.iss)) ||
      payload.aud !== clientId || (payload.azp !== undefined && payload.azp !== clientId) ||
      typeof payload.exp !== 'number' || payload.exp <= nowSeconds || typeof payload.iat !== 'number' || payload.iat > nowSeconds + 60 ||
      typeof payload.nonce !== 'string' || !fixedEqual(hashSecret(payload.nonce), nonceHash) ||
      typeof payload.sub !== 'string' || !payload.sub || payload.sub.length > 255 || payload.email_verified !== true ||
      typeof payload.email !== 'string' || payload.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)) {
    throw new AcademyError(401, 'GOOGLE_IDENTITY_INVALID', 'Identitas Google tidak dapat diverifikasi');
  }
  const email = payload.email.trim().toLowerCase();
  const name = typeof payload.name === 'string' ? payload.name.trim().slice(0,160) : '';
  return { subject: payload.sub, email, name: name || 'Peserta Academy' };
}

export const exchangeGoogleCode: GoogleExchange = async (settings, code, verifier, nonceHash) => {
  try {
    // Fixed TLS endpoint, form body, no redirects, bounded exchange timeout.
    const response = await fetch(TOKEN_ENDPOINT, { method:'POST', redirect:'error', signal:AbortSignal.timeout(10_000),
      headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams({
        grant_type:'authorization_code',code,code_verifier:verifier,redirect_uri:settings.redirectUri,
        client_id:settings.clientId,client_secret:settings.clientSecret,
      }) });
    if (!response.ok) throw Error('Google exchange rejected');
    const json = await response.json() as { id_token?: unknown };
    if (typeof json.id_token !== 'string' || json.id_token.length > 16_384) throw Error('Invalid ID token');
    // Official Google verifier validates signature, certificates, issuer and
    // audience. Never trust a decoded JWT without this step.
    const client = new OAuth2Client(settings.clientId);
    const ticket = await client.verifyIdToken({ idToken:json.id_token, audience:settings.clientId });
    return validateGoogleClaims(ticket.getPayload(), settings.clientId, nonceHash);
  } catch (error) {
    if (error instanceof AcademyError) throw error;
    throw new AcademyError(401, 'GOOGLE_IDENTITY_INVALID', 'Identitas Google tidak dapat diverifikasi');
  }
};

export async function startGoogleLogin(input: { purpose: Purpose; returnTo?: string; consent: boolean }) {
  const settings = googleConfig();
  const now = new Date(), state = randomSecret(), binding = randomSecret(), nonce = randomSecret(), verifier = randomSecret();
  const returnTo = safeReturnTo(input.returnTo,input.purpose);
  await prisma.academyGoogleAttempt.deleteMany({ where:{ expiresAt:{ lte:now } } });
  await prisma.academySession.deleteMany({ where:{ OR:[{expiresAt:{ lte:now }},{revokedAt:{ lt:new Date(now.getTime()-7*86400000) }}] } });
  await prisma.academyGoogleAttempt.create({ data:{ stateHash:hashSecret(state), bindingHash:hashSecret(binding), nonceHash:hashSecret(nonce), codeVerifier:verifier,
    purpose:input.purpose, returnTo, consent:input.consent, createdAt:now, expiresAt:new Date(now.getTime()+FLOW_MS) } });
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({ client_id:settings.clientId,redirect_uri:settings.redirectUri,response_type:'code',scope:'openid email profile',
    state,nonce,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',access_type:'online',prompt:'select_account' }).toString();
  return { authorizationUrl:url.toString(), binding, expiresIn:FLOW_MS/1000 };
}

async function consumeAttempt(state: string,binding: string) {
  const now = new Date(), stateHash=hashSecret(state), bindingHash=hashSecret(binding);
  return prisma.$transaction(async tx=>{
    const attempt=await tx.academyGoogleAttempt.findUnique({where:{stateHash}});
    if(!attempt || !fixedEqual(attempt.bindingHash,bindingHash) || attempt.expiresAt <= now) throw new AcademyError(401,'OAUTH_STATE_INVALID','Sesi login tidak valid atau sudah berakhir');
    // Atomic delete condition prevents a second callback even under concurrent requests.
    const result=await tx.academyGoogleAttempt.deleteMany({where:{id:attempt.id,stateHash,bindingHash,expiresAt:{gt:now}}});
    if(result.count!==1)throw new AcademyError(401,'OAUTH_STATE_INVALID','Sesi login telah digunakan');
    return attempt;
  });
}

function retryable(error:unknown){return typeof error==='object'&&error!==null&&['P2002','P2034'].includes(String((error as {code?:unknown}).code));}

export async function establishGoogleIdentity(identity: VerifiedGoogleIdentity, purpose: Purpose, consent: boolean) {
  for(let attempt=0;attempt<4;attempt++){
    try {
      return await prisma.$transaction(async tx=>{
        const existing=await tx.academyIdentity.findUnique({where:{provider_subject:{provider:'GOOGLE',subject:identity.subject}},select:{user:{select:{id:true,role:true,isActive:true}}}});
        if(existing){
          if(!existing.user.isActive || !isAcademyRole(existing.user.role))throw new AcademyError(403,'ACCOUNT_DISABLED','Akun Academy tidak aktif');
          // Stable Google subject, never link or promote a different account by email.
          return issueSession(tx,existing.user.id,purpose,'GOOGLE');
        }
        if(!registrationEnabled() || !consent || purpose!=='LEARN')throw new AcademyError(403,'REGISTRATION_CLOSED','Pendaftaran peserta belum tersedia');
        const collision=await tx.user.findFirst({where:{email:{equals:identity.email,mode:'insensitive'}},select:{id:true}});
        if(collision)throw new AcademyError(409,'ACCOUNT_CONFLICT','Email telah memiliki akun Manara. Gunakan metode masuk yang sudah ada atau hubungi tim Manara.');
        const user=await tx.user.create({data:{email:identity.email,name:identity.name,password:null,role:'ACADEMY_LEARNER'},select:{id:true}});
        await tx.academyIdentity.create({data:{userId:user.id,provider:'GOOGLE',subject:identity.subject}});
        return issueSession(tx,user.id,'LEARN','GOOGLE');
      },{isolationLevel:Prisma.TransactionIsolationLevel.Serializable});
    } catch(error){ if(!retryable(error)||attempt===3)throw error; }
  }
  throw new AcademyError(409,'ACCOUNT_CONFLICT','Silakan ulangi login');
}

export async function completeGoogleLogin(input:{state:string;binding:string;code:string}, exchange:GoogleExchange=exchangeGoogleCode){
  const settings=googleConfig();
  const attempt=await consumeAttempt(input.state,input.binding);
  // State is consumed before external exchange; a failed code cannot be replayed.
  const identity=await exchange(settings,input.code,attempt.codeVerifier,attempt.nonceHash);
  const session=await establishGoogleIdentity(identity,attempt.purpose,attempt.consent);
  return {...session,returnTo:safeReturnTo(attempt.returnTo,attempt.purpose)};
}
