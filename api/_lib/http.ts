/** Vercel Node 함수와 로컬 개발 서버가 같이 쓰는 최소 HTTP 도우미(Vercel 전용 헬퍼에 의존하지 않는다). */
import type { IncomingMessage, ServerResponse } from 'node:http';

export type Req = IncomingMessage & { body?: unknown };
export type Res = ServerResponse;

export function send(res: Res, status: number, data: unknown, headers: Record<string, string> = {}) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(data));
}

export async function readJson(req: Req, limit = 256 * 1024): Promise<unknown> {
  if (req.body !== undefined && req.body !== null && typeof req.body !== 'string' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') return JSON.parse(req.body);
  if (Buffer.isBuffer(req.body)) return JSON.parse(req.body.toString('utf8'));
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error('too large');
    chunks.push(c as Buffer);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null');
}

export function query(req: Req): URLSearchParams {
  return new URL(req.url || '/', 'http://local').searchParams;
}

export function clientIp(req: Req): string {
  const f = req.headers['x-forwarded-for'];
  return (Array.isArray(f) ? f[0] : f)?.split(',')[0].trim() || req.socket?.remoteAddress || 'unknown';
}
