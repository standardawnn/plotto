/**
 * 관리자 인증. 비밀번호(UT_ADMIN_PASSWORD)를 서버에서만 확인하고, 서명된 HttpOnly 쿠키(12시간)를 발급한다.
 * 백오피스의 모든 /api/admin/* 요청은 requireAdmin 을 통과해야 한다. PostHog Personal API Key 같은 비밀값은 서버에만 있다.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import { clientIp, send, type Req, type Res } from './http.js';

const COOKIE = 'ut_admin';
const TTL_MS = 12 * 60 * 60 * 1000;

function secret(): string | null { return process.env.UT_ADMIN_SECRET || null; }
const sign = (payload: string, key: string) => createHmac('sha256', key).update(payload).digest('base64url');

function safeEqual(a: string, b: string) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function adminConfigured(): boolean { return !!process.env.UT_ADMIN_PASSWORD && !!secret(); }

const attempts = new Map<string, { n: number; until: number }>();
export function checkPassword(req: Req, password: unknown): 'ok' | 'bad' | 'locked' {
  const ip = clientIp(req), now = Date.now();
  const a = attempts.get(ip);
  if (a && a.until > now) return 'locked';
  const ok = typeof password === 'string' && !!process.env.UT_ADMIN_PASSWORD && safeEqual(password, process.env.UT_ADMIN_PASSWORD);
  if (ok) { attempts.delete(ip); return 'ok'; }
  const n = (a?.n ?? 0) + 1;
  attempts.set(ip, { n, until: n >= 5 ? now + 5 * 60_000 : 0 });
  return 'bad';
}

export function issueCookie(res: Res, req: Req) {
  const exp = String(Date.now() + TTL_MS);
  const value = `${exp}.${sign(exp, secret()!)}`;
  const secure = (req.headers['x-forwarded-proto'] ?? 'http') === 'https' || process.env.VERCEL === '1';
  res.setHeader('set-cookie', `${COOKIE}=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${TTL_MS / 1000}${secure ? '; Secure' : ''}`);
}

export function clearCookie(res: Res) {
  res.setHeader('set-cookie', `${COOKIE}=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0`);
}

export function isAdmin(req: Req): boolean {
  const key = secret();
  if (!key) return false;
  const raw = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!raw) return false;
  const [exp, sig] = raw.split('.');
  if (!exp || !sig || !safeEqual(sig, sign(exp, key))) return false;
  return Number(exp) > Date.now();
}

/** 통과하지 못하면 응답을 보내고 false 를 돌려준다. */
export function requireAdmin(req: Req, res: Res): boolean {
  if (!adminConfigured()) { send(res, 503, { error: 'admin_not_configured' }); return false; }
  if (!isAdmin(req)) { send(res, 401, { error: 'unauthorized' }); return false; }
  return true;
}
