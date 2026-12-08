/**
 * 로컬 UT 확인용 서버: dist/ 정적 파일 + api/ 함수(Vercel 과 같은 핸들러)를 한 포트에서 띄운다.
 *   VITE_UT_MODE=1 npm run build && npm run ut:dev
 * 환경변수는 .env.ut.local(없으면 기본값: 파일 저장소, 키 'local-key', 비밀번호 'local-admin')에서 읽는다.
 */
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';

const envFile = resolve('.env.ut.local');
if (existsSync(envFile)) for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2]; }
process.env.UT_STORE ??= 'file';
process.env.UT_LINK_KEYS ??= 'local-key';
process.env.UT_ADMIN_PASSWORD ??= 'local-admin';
process.env.UT_ADMIN_SECRET ??= 'local-secret-change-me';

const routes: Record<string, () => Promise<{ default: (req: any, res: any) => unknown }>> = {
  '/api/ut/events': () => import('../api/ut/events.ts'),
  '/api/ut/verify': () => import('../api/ut/verify.ts'),
  '/api/ut/recording': () => import('../api/ut/recording.ts'),
  '/api/admin/review': () => import('../api/admin/review.ts'),
  '/api/admin/session-type': () => import('../api/admin/session-type.ts'),
  '/api/admin/export': () => import('../api/admin/export.ts'),
  '/api/admin/recordings': () => import('../api/admin/recordings.ts'),
  '/api/admin/auth': () => import('../api/admin/auth.ts'),
  '/api/admin/events': () => import('../api/admin/events.ts'),
  '/api/admin/tasks': () => import('../api/admin/tasks.ts'),
  '/api/admin/posthog': () => import('../api/admin/posthog.ts'),
};
const types: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.jpg': 'image/jpeg' };
const root = resolve('dist');
const port = Number(process.env.PORT || 4180);

createServer(async (req, res) => {
  const path = new URL(req.url || '/', 'http://x').pathname;
  if (routes[path]) { try { return void (await (await routes[path]()).default(req, res)); } catch (e) { console.error(e); res.statusCode = 500; return void res.end('error'); } }
  let file = join(root, decodeURIComponent(path === '/admin' ? '/admin/index.html' : path));
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
  if (!file.startsWith(root) || !existsSync(file)) { res.statusCode = 404; return void res.end('not found'); }
  res.setHeader('content-type', types[extname(file)] || 'application/octet-stream');
  res.end(readFileSync(file));
}).listen(port, '0.0.0.0', () => console.log(`UT dev server http://localhost:${port}  (참여: /?k=${process.env.UT_LINK_KEYS!.split(',')[0]}  관리자: /admin)`));
