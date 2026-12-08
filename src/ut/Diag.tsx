import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { UT_VERIFY, BUILD_VERSION } from './env';
import { peekLinkKey } from './store';

/**
 * 모바일 진단 패널 — Development 링크(서버가 링크 키로 판정)에서만 나타난다. 연구·파일럿 참여자에게는 그리지도 않고 아무것도 기록하지 않는다.
 * 실기기에서 보이는 영역 수치와 하단 CTA 위치를 모아 복사할 수 있게 한다. 앱 화면·UT 데이터에는 영향을 주지 않는다(읽기만 한다).
 */
type Probe = Record<string, number | string | boolean | null>;
const r0 = (n: number) => Math.round(n * 10) / 10;

/** 단위별 실제 픽셀 높이: 숨긴 상자에 그 단위를 넣어 브라우저가 계산한 값을 읽는다 */
function unitProbes(doc: Document): Probe {
  const out: Probe = {};
  const host = doc.documentElement;
  const units: [string, string][] = [['100vh', '100vh'], ['100svh', '100svh'], ['100lvh', '100lvh'], ['100dvh', '100dvh'], ['100%', '100%'], ['fixed top0+bottom0', '']];
  for (const [label, h] of units) {
    const d = doc.createElement('div');
    d.style.cssText = label.startsWith('fixed') ? 'position:fixed;left:0;top:0;bottom:0;width:0;visibility:hidden;pointer-events:none' : `position:fixed;left:0;top:0;width:0;height:${h};visibility:hidden;pointer-events:none`;
    host.appendChild(d); out[label] = r0(d.getBoundingClientRect().height); d.remove();
  }
  const sa = doc.createElement('div');
  sa.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)';
  host.appendChild(sa); const cs = (doc.defaultView as Window).getComputedStyle(sa);
  out['safe-area top/right/bottom/left'] = [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].map(v => parseFloat(v) || 0).join(' / '); sa.remove();
  return out;
}

function windowMetrics(w: Window): Probe {
  const d = w.document, de = d.documentElement, vv = w.visualViewport;
  const meta = d.querySelector('meta[name=viewport]')?.getAttribute('content') ?? '(없음)';
  return {
    innerWidth: w.innerWidth, innerHeight: w.innerHeight, 'documentElement.clientWidth': de.clientWidth, 'documentElement.clientHeight': de.clientHeight,
    'documentElement.scrollHeight': de.scrollHeight, 'body.scrollHeight': d.body?.scrollHeight ?? null,
    'visualViewport.width': vv ? r0(vv.width) : null, 'visualViewport.height': vv ? r0(vv.height) : null, 'visualViewport.offsetTop': vv ? r0(vv.offsetTop) : null,
    'visualViewport.offsetLeft': vv ? r0(vv.offsetLeft) : null, 'visualViewport.scale': vv ? r0(vv.scale) : null,
    'viewport meta': meta, 'viewport-fit=cover': /viewport-fit\s*=\s*cover/.test(meta), 'scrollY': r0(w.scrollY),
    ...unitProbes(d),
  };
}

type Cta = { text: string; pos: string; top: number; bottom: number; h: number; belowVisible: boolean; partly: boolean };

function collectCtas(frame: HTMLIFrameElement, visibleBottomInShell: number): Cta[] {
  const out: Cta[] = [];
  let doc: Document | null = null; try { doc = frame.contentDocument; } catch { doc = null; }
  if (!doc) return out;
  const fr = frame.getBoundingClientRect();
  const w = doc.defaultView as Window;
  for (const el of Array.from(doc.querySelectorAll<HTMLElement>('button,a[href],[role=button],[role=tab],input[type=button],input[type=submit]'))) {
    const s = w.getComputedStyle(el);
    if (s.display === 'none' || s.visibility === 'hidden' || +s.opacity === 0) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.right <= 0 || r.left >= w.innerWidth) continue;
    const top = fr.top + r.top, bottom = fr.top + r.bottom;
    if (bottom <= 0 || top >= fr.bottom + 200) continue;
    let pos = 'scroll', n: HTMLElement | null = el;
    while (n && n !== doc.body && n !== doc.documentElement) { const p = w.getComputedStyle(n).position; if (p === 'fixed' || p === 'sticky' || p === 'absolute') { pos = p; break; } n = n.parentElement; }
    const mid = (top + bottom) / 2;
    out.push({ text: (el.innerText || el.getAttribute('aria-label') || el.className || el.tagName).toString().replace(/\s+/g, ' ').trim().slice(0, 22), pos, top: r0(top), bottom: r0(bottom), h: r0(r.height), belowVisible: mid > visibleBottomInShell, partly: bottom > visibleBottomInShell && mid <= visibleBottomInShell });
  }
  return out.sort((a, b) => b.bottom - a.bottom);
}

/** 가시 영역 아래로 삐져나가는 요소(고정·절대·sticky 위치만). 스크롤로 닿는 일반 콘텐츠는 제외한다. */
function overflowing(frame: HTMLIFrameElement, visibleBottomInShell: number): string[] {
  const out: string[] = [];
  let doc: Document | null = null; try { doc = frame.contentDocument; } catch { doc = null; }
  if (!doc) return out;
  const fr = frame.getBoundingClientRect(); const w = doc.defaultView as Window;
  for (const el of Array.from(doc.body.querySelectorAll<HTMLElement>('*'))) {
    const s = w.getComputedStyle(el);
    if (!/(fixed|sticky|absolute)/.test(s.position) || s.display === 'none' || s.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || r.height > 2000) continue;
    const bottom = fr.top + r.bottom;
    if (bottom > visibleBottomInShell + 1 && fr.top + r.top < visibleBottomInShell) out.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/)[0].slice(0, 24) : ''} ${s.position} bottom=${r0(bottom)} (+${r0(bottom - visibleBottomInShell)}px)`);
    if (out.length >= 12) break;
  }
  return out;
}

function snapshot(frame: HTMLIFrameElement | null, bar: string) {
  const shell = windowMetrics(window);
  const fr = frame?.getBoundingClientRect();
  const visibleBottom = Math.min(window.innerHeight, window.visualViewport ? window.visualViewport.offsetTop + window.visualViewport.height : window.innerHeight);
  let inner: Probe | null = null;
  try { inner = frame?.contentWindow ? windowMetrics(frame.contentWindow) : null; } catch { inner = null; }
  const css = getComputedStyle(document.documentElement);
  return {
    at: new Date().toISOString(), build: BUILD_VERSION, ua: navigator.userAgent, standalone: !!((navigator as unknown as { standalone?: boolean }).standalone) || matchMedia('(display-mode: standalone)').matches,
    dpr: window.devicePixelRatio, screen: `${screen.width}x${screen.height}`, appH: css.getPropertyValue('--app-h').trim() || '(없음: CSS fallback)', visibleBottom: r0(visibleBottom), bar,
    shell,
    frame: fr ? { top: r0(fr.top), bottom: r0(fr.bottom), height: r0(fr.height), css: frame ? getComputedStyle(frame).height : '', 'bottom - visibleBottom': r0(fr.bottom - visibleBottom), src: (() => { try { return frame!.contentWindow!.location.pathname + frame!.contentWindow!.location.search.replace(/(code|k)=[^&]+/g, '$1=…'); } catch { return '?'; } })() } : null,
    inner,
    ctas: frame ? collectCtas(frame, visibleBottom).slice(0, 14) : [],
    overflow: frame ? overflowing(frame, visibleBottom) : [],
  };
}

type Snap = ReturnType<typeof snapshot>;
const fmt = (o: Probe | null | undefined) => (o ? Object.entries(o).map(([k, v]) => `  ${k}: ${v}`).join('\n') : '  (없음)');
function toText(s: Snap, history: string[]): string {
  return [
    `[Plotto UT 진단] build=${s.build} ${s.at}`, `UA: ${s.ua}`, `standalone=${s.standalone} dpr=${s.dpr} screen=${s.screen} --app-h=${s.appH}`, `보이는 영역 아래 끝(visualViewport 기준)=${s.visibleBottom} ${s.bar}`,
    '', '== 셸(최상위) ==', fmt(s.shell), '', '== 앱 iframe ==', fmt(s.frame as Probe | null), '', '== iframe 내부 ==', fmt(s.inner),
    '', '== 하단 CTA/버튼 (셸 좌표, 아래쪽부터) ==', ...s.ctas.map(c => `  ${c.belowVisible ? '[가려짐]' : c.partly ? '[일부 가려짐]' : '[보임]'} ${c.text} | ${c.pos} | top ${c.top} bottom ${c.bottom} h ${c.h}`),
    '', '== 보이는 영역 아래로 넘는 고정/절대/sticky 요소 ==', ...(s.overflow.length ? s.overflow.map(x => '  ' + x) : ['  (없음)']),
    '', '== 도구막대 변화 기록(최근) ==', ...(history.length ? history.map(x => '  ' + x) : ['  (아직 없음 — 주소창을 접거나 펼쳐 보세요)']),
  ].join('\n');
}

export function UtDiag({ frame }: { frame: RefObject<HTMLIFrameElement | null> }) {
  const [linkKey, setLinkKey] = useState(() => peekLinkKey());
  const [allowed, setAllowed] = useState(false);
  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState<Snap | null>(null);
  const [lines, setLines] = useState(false);
  const [msg, setMsg] = useState('');
  const hist = useRef<string[]>([]);
  const last = useRef('');

  useEffect(() => { if (linkKey) return; const t = setTimeout(() => setLinkKey(peekLinkKey()), 1500); return () => clearTimeout(t); }, [linkKey]);
  // 서버가 Development 링크 키라고 답한 경우에만 켠다. 그 밖(연구·파일럿·실패)에는 아무것도 그리지 않는다.
  useEffect(() => {
    if (!linkKey) return;
    let live = true;
    fetch(UT_VERIFY, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ut-key': linkKey }, body: JSON.stringify({ diag: true }) })
      .then(r => (r.ok ? r.json() : null)).then(j => { if (live && j && j.diag === true) setAllowed(true); }).catch(() => { /* 진단은 선택 기능 */ });
    return () => { live = false; };
  }, [linkKey]);

  const bar = useCallback(() => {
    const vv = window.visualViewport;
    return vv ? `(innerH−vvH−vvTop=${r0(window.innerHeight - vv.height - vv.offsetTop)})` : '';
  }, []);
  const take = useCallback(() => {
    const s = snapshot(frame.current, bar()); setSnap(s);
    const sig = `${s.shell.innerHeight}|${s.shell['visualViewport.height']}|${s.shell['visualViewport.offsetTop']}|${s.shell['100svh']}|${s.shell['100lvh']}|${s.shell['100dvh']}|${s.frame?.height}`;
    if (sig !== last.current) {
      last.current = sig;
      hist.current = [`${new Date().toLocaleTimeString('ko-KR', { hour12: false })} innerH=${s.shell.innerHeight} clientH=${s.shell['documentElement.clientHeight']} vvH=${s.shell['visualViewport.height']} vvTop=${s.shell['visualViewport.offsetTop']} svh=${s.shell['100svh']} lvh=${s.shell['100lvh']} dvh=${s.shell['100dvh']} frameH=${s.frame?.height} frameBottom=${s.frame?.bottom}`, ...hist.current].slice(0, 25);
    }
  }, [frame, bar]);

  useEffect(() => {
    if (!allowed) return;
    take();
    const vv = window.visualViewport;
    const on = () => take();
    addEventListener('resize', on); addEventListener('orientationchange', on); vv?.addEventListener('resize', on); vv?.addEventListener('scroll', on);
    const t = setInterval(take, open ? 1000 : 2500);
    return () => { removeEventListener('resize', on); removeEventListener('orientationchange', on); vv?.removeEventListener('resize', on); vv?.removeEventListener('scroll', on); clearInterval(t); };
  }, [allowed, open, take]);

  if (!allowed) return null;
  const copy = async () => {
    const text = toText(snapshot(frame.current, bar()), hist.current);
    try { await navigator.clipboard.writeText(text); setMsg('복사했어요'); }
    catch {
      const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0'; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); setMsg('복사했어요'); } catch { setMsg('복사하지 못했어요. 아래 글을 길게 눌러 선택하세요'); }
      ta.remove();
    }
    setTimeout(() => setMsg(''), 2500);
  };
  const fb = frame.current?.getBoundingClientRect();
  const vv = window.visualViewport;
  const visBottom = Math.min(window.innerHeight, vv ? vv.offsetTop + vv.height : window.innerHeight);
  return (
    <div data-ut-diag style={{ position: 'fixed', zIndex: 400, left: 6, top: 6, fontFamily: 'ui-monospace,Menlo,monospace', fontSize: 11, color: '#111' }}>
      {lines && fb && <>
        <div style={{ position: 'fixed', left: 0, right: 0, top: Math.max(0, fb.bottom - 2), height: 2, background: '#e11', pointerEvents: 'none' }} />
        <div style={{ position: 'fixed', left: 0, right: 0, top: Math.max(0, visBottom - 2), height: 2, background: '#16f', pointerEvents: 'none' }} />
      </>}
      {!open ? <button type="button" onClick={() => setOpen(true)} style={{ border: 0, borderRadius: 8, background: '#111c', color: '#fff', padding: '4px 8px', fontSize: 11 }}>DIAG {BUILD_VERSION}</button> : (
        <div style={{ width: 'min(94vw,420px)', maxHeight: `calc(${snap?.visibleBottom ?? 600}px - 16px)`, overflow: 'auto', background: '#fffffff2', border: '1px solid #999', borderRadius: 10, padding: 10, WebkitOverflowScrolling: 'touch' }}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 6 }}>
            <button type="button" onClick={copy}>복사</button><button type="button" onClick={take}>새로 측정</button>
            <button type="button" onClick={() => setLines(v => !v)}>{lines ? '경계선 끄기' : '경계선 켜기'}</button><button type="button" onClick={() => setOpen(false)}>닫기</button>
            <span>{msg}</span>
          </div>
          <div style={{ marginBottom: 4 }}>빨강=앱 화면 아래 끝 · 파랑=보이는 영역 아래 끝(visualViewport). 빨강이 안 보이면 앱 화면이 보이는 영역을 넘는 것입니다.</div>
          <pre style={{ margin: 0, whiteSpace: 'pre-wrap', wordBreak: 'break-all', userSelect: 'text', WebkitUserSelect: 'text' }}>{snap ? toText(snap, hist.current) : '측정 중…'}</pre>
        </div>
      )}
    </div>
  );
}
