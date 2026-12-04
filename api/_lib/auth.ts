/**
 * 관리자 인증. 비밀번호(UT_ADMIN_PASSWORD)를 서버에서만 확인하고, 서명된 HttpOnly 쿠키(12시간)를 발급한다.
 * 백오피스의 모든 /api/admin/* 요청은 requireAdmin 을 통과해야 한다. PostHog Personal API Key 같은 비밀값은 서버에만 있다.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { clientIp, send, type Req, type Res } from './http.js';

const COOKIE = 'ut_admin';
const TTL_MS = 8 * 60 * 60 * 1000;

/**
 * 쿠키 서명 키 = UT_ADMIN_SECRET + 비밀번호 해시. 둘 중 하나를 Vercel 에서 바꾸면 기존 쿠키는 서명이 맞지 않아 즉시 무효가 된다.
 * (서버에 세션 저장소가 없는 구조라 개별 쿠키를 서버에서 폐기할 수는 없다. 로그아웃은 브라우저 쿠키를 지우고, 유출이 의심되면 UT_ADMIN_SECRET 을 바꾼다.)
 */
function secret(): string | null {
  const s = process.env.UT_ADMIN_SECRET, pw = process.env.UT_ADMIN_PASSWORD;
  if (!s || !pw) return null;
  return `${s}:${createHash('sha256').update(pw).digest('hex')}`;
}
const sign = (payload: string, key: string) => createHmac('sha256', key).update(payload).digest('base64url');

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function adminConfigured(): boolean { return !!process.env.UT_ADMIN_PASSWORD && !!process.env.UT_ADMIN_SECRET && (process.env.UT_ADMIN_SECRET.length >= 16); }

/**
 * 로그인 시도 제한: IP 당 5회 실패 시 5분 잠금 + 인스턴스 전체 20회 실패 시 1분 잠금.
 * 서버리스 인스턴스마다 메모리가 따로라 완벽한 제한은 아니다(전역 제한이 필요하면 Vercel Firewall 의 Rate Limiting 규칙을 /api/admin/auth 에 추가).
 */
const attempts = new Map<string, { n: number; until: number }>();
let globalFails: { n: number; until: number } = { n: 0, until: 0 };
export function checkPassword(req: Req, password: unknown): 'ok' | 'bad' | 'locked' {
  const ip = clientIp(req), now = Date.now();
  const a = attempts.get(ip);
  if ((a && a.until > now) || globalFails.until > now) return 'locked';
  const ok = typeof password === 'string' && !!process.env.UT_ADMIN_PASSWORD && safeEqual(password, process.env.UT_ADMIN_PASSWORD);
  if (ok) { attempts.delete(ip); globalFails = { n: 0, until: 0 }; return 'ok'; }
  const n = (a?.n ?? 0) + 1;
  attempts.set(ip, { n, until: n >= 5 ? now + 5 * 60_000 : 0 });
  const g = globalFails.n + 1;
  globalFails = { n: g, until: g >= 20 ? now + 60_000 : 0 };
  if (attempts.size > 500) for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
  return 'bad';
}

export function issueCookie(res: Res, req: Req) {
  const exp = String(Date.now() + TTL_MS);
  const nonce = randomBytes(6).toString('base64url');
  const value = `${exp}.${nonce}.${sign(`${exp}.${nonce}`, secret()!)}`;
  res.setHeader('set-cookie', cookieAttrs(req, value, TTL_MS / 1000));
}

/** 발급과 삭제가 같은 Path·SameSite·Secure 속성을 쓴다(속성이 다르면 브라우저가 삭제를 무시한다). Domain 은 지정하지 않는다(호스트 전용 쿠키). */
function cookieAttrs(req: Req, value: string, maxAge: number) {
  const secure = (req.headers['x-forwarded-proto'] ?? 'http') === 'https' || process.env.VERCEL === '1';
  return `${COOKIE}=${value}; Path=${PATH}; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${maxAge === 0 ? '; Expires=Thu, 01 Jan 1970 00:00:00 GMT' : ''}${secure ? '; Secure' : ''}`;
}
const PATH = '/api/admin';

export function clearCookie(res: Res, req: Req) {
  res.setHeader('set-cookie', cookieAttrs(req, '', 0));
}

export function isAdmin(req: Req): boolean {
  const key = secret();
  if (!key) return false;
  const raw = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw) return false;
  const [exp, nonce, sig] = raw.split('.');
  if (!exp || !nonce || !sig || !safeEqual(sig, sign(`${exp}.${nonce}`, key))) return false;
  return Number(exp) > Date.now();
}

/** 통과하지 못하면 응답을 보내고 false 를 돌려준다. */
export function requireAdmin(req: Req, res: Res): boolean {
  if (!adminConfigured()) { send(res, 503, { error: 'admin_not_configured' }); return false; }
  if (!isAdmin(req)) { send(res, 401, { error: 'unauthorized' }); return false; }
  // 상태를 바꾸는 요청은 JSON 으로만 받는다(단순 폼 전송을 통한 교차 사이트 요청 차단. SameSite=Strict 쿠키와 함께 방어)
  if (req.method && !['GET', 'HEAD'].includes(req.method) && !String(req.headers['content-type'] || '').startsWith('application/json')) { send(res, 415, { error: 'json_required' }); return false; }
  return true;
}
