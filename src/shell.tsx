import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './shell.css';
import { flows } from './journey';
import { markCrossNavigation } from './navHistory';
import { ErrorBoundary } from './ErrorBoundary';
import { identifyUser, resetUser } from './posthog';
import { lazy, Suspense } from 'react';

const UtDiag = import.meta.env.VITE_UT_MODE === '1' ? lazy(() => import('./ut/Diag').then(m => ({ default: m.UtDiag }))) : null;
// UT 배포(VITE_UT_MODE=1)에서만 UT 패널과 수집 코드를 불러온다. 일반 배포에는 들어가지 않는다.
const UtHost = import.meta.env.VITE_UT_MODE === '1' ? lazy(() => import('./ut/UtHost').then(m => ({ default: m.UtHost }))) : null;

// Full-screen host. The prototype always fills the device it runs on — phone,
// tablet or desktop — at real CSS pixels; each screen lays itself out for the
// width/height it is given (see public/responsive.css).
/** UT 상태가 없거나 아직 동의·안내 단계인지(UtHost 의 store 와 같은 저장 키). */
function utNotStarted(): boolean {
  try {
    const s = JSON.parse(localStorage.getItem('ut.plotto.state.v2') || 'null') as { phase?: string; utSessionId?: string; linkKey?: string } | null;
    const q = new URLSearchParams(location.search), urlKey = q.get('k') || q.get('ut');
    // 새 링크 키로 들어오면 UtHost 가 새 세션(동의부터)으로 시작한다(store.ts loadState 와 같은 기준)
    if (!s || !s.utSessionId || q.has('ut-reset') || (urlKey && s.linkKey && urlKey !== s.linkKey)) return true;
    return s.phase === 'consent' || s.phase === 'intro';
  } catch { return false; }
}
let deferredSrc: string | null = null;

function App() {
  const frame = useRef<HTMLIFrameElement>(null);
  // ?kbdebug=1 shows the keyboard numbers on screen (diagnostics for the chat composer)
  const debug = /[?&#]kbdebug/.test(location.search + location.hash);
  const [dbg, setDbg] = useState('');
  const [dbgFrame, setDbgFrame] = useState('');
  const [fit, setFit] = useState(false);
  const [box, setBox] = useState<{ top: number; height: number } | null>(null);
  const [initial] = useState(() => {
    // 카카오(Supabase) 로그인에서 돌아온 경우: 결과(?code= / ?error=)를 온보딩 화면에 그대로 넘긴다.
    // 넘기지 않으면 결과가 사라지고 온보딩 첫 화면부터 다시 시작된다. 주소창에서는 결과를 지운다.
    const q = new URLSearchParams(location.search), h = new URLSearchParams(location.hash.slice(1));
    if (q.has('code') || q.has('error') || h.has('error')) {
      const src = `./onboarding/launch.html${location.search}${location.hash}`;
      history.replaceState(null, '', location.pathname);
      return src;
    }
    const src = (flows as readonly string[]).includes(h.get('flow') || '') ? `./mobile.html?${h}` : './onboarding/launch.html';
    // UT 빌드: 참여 동의·안내(시작하기 전)에는 앱을 띄우지 않는다. 동의 화면 뒤에서 온보딩이 먼저 재생되다가
    // "시작하기" 때 처음부터 다시 열려 온보딩이 두 번 시작되는 것처럼 보였다. 앱은 UtHost 가 시작할 때 연다(data-ut-src).
    if (import.meta.env.VITE_UT_MODE === '1' && utNotStarted()) { deferredSrc = src; return 'about:blank'; }
    return src;
  });

  useEffect(() => {
    const message = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow) return;
      if (e.data?.type === 'plotto:kbfit') { setFit(!!e.data.on); return; }
      if (e.data?.type === 'plotto:authenticated' && typeof e.data.userId === 'string' && e.data.userId) { identifyUser(e.data.userId); return; }
      if (e.data?.type === 'plotto:logout') { resetUser(); return; }
      if (e.data?.type === 'plotto:kbdebug') { setDbgFrame(`screen: own=${e.data.own} fromShell=${e.data.fromShell}`); return; }
      if (e.data?.type === 'plotto:navigate') {
        const map: Record<number, string> = e.data.stage ? { 2: 'intervention', 3: 'proposal', 4: 'booking', 5: 'session' } : { 1: 'project', 2: 'feedback', 3: 'classification' };
        const next = map[e.data.stage || e.data.screen];
        if (next && frame.current) markCrossNavigation();
        if (next && frame.current) frame.current.src = `./mobile.html?flow=${next}&entry=chat`;
        return;
      }
      if (e.data?.type === 'plotto:route' && (flows as readonly string[]).includes(e.data.flow)) {
        history.replaceState(null, '', `${location.pathname}${location.search}#${new URLSearchParams({ flow: e.data.flow, entry: e.data.entry || '' })}`);
      }
    };
    addEventListener('message', message);
    return () => removeEventListener('message', message);
  }, []);

  // iOS Safari does not report the on-screen keyboard to a page inside an iframe, so the chat composer could stay
  // hidden behind it. Measure the keyboard here, on the top-level page, and tell the screen how tall it is.
  // Chat screens ask for the frame to be sized to the visible area (above the on-screen keyboard) while they are
  // shown. iOS otherwise pans the whole page, so the header scrolls off the top and the composer stays hidden.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let last = -1;
    const send = () => {
      if (fit) {
        setBox({ top: Math.round(vv.offsetTop), height: Math.round(vv.height) });
        if (last !== 0) { last = 0; frame.current?.contentWindow?.postMessage({ type: 'plotto:kb', inset: 0 }, location.origin); }
        return;
      }
      setBox(null);
      // How far the bottom edge of the screen frame lies below the bottom of the visible area (above the keyboard).
      const bottom = frame.current ? frame.current.getBoundingClientRect().bottom : window.innerHeight;
      const inset = Math.max(0, Math.round(bottom - (vv.offsetTop + vv.height)));
      if (debug) setDbg(`shell: innerH=${Math.round(window.innerHeight)} frameBottom=${Math.round(bottom)} vvH=${Math.round(vv.height)} vvTop=${Math.round(vv.offsetTop)} inset=${inset} fit=${fit}`);
      if (inset === last) return;
      last = inset;
      frame.current?.contentWindow?.postMessage({ type: 'plotto:kb', inset }, location.origin);
    };
    vv.addEventListener('resize', send);
    vv.addEventListener('scroll', send);
    send();
    return () => { vv.removeEventListener('resize', send); vv.removeEventListener('scroll', send); };
  }, [fit, debug]);

  return (
    <>
      <iframe className="app-frame" ref={frame} title="Plotto" src={initial} data-ut-src={deferredSrc ?? undefined} allow="microphone; camera; autoplay" style={box ? { top: box.top, height: box.height, bottom: 'auto' } : undefined} />
      {UtHost && <ErrorBoundary label="ut"><Suspense fallback={null}><UtHost frame={frame} /></Suspense></ErrorBoundary>}
      {UtDiag && <ErrorBoundary label="ut-diag"><Suspense fallback={null}><UtDiag frame={frame} /></Suspense></ErrorBoundary>}
      {debug && <div style={{ position: 'fixed', top: 54, left: 8, right: 8, zIndex: 99999, background: '#000c', color: '#9f9', font: '11px/1.4 monospace', padding: 6, pointerEvents: 'none', whiteSpace: 'pre-wrap' }}>{dbg || 'shell: waiting for keyboard'}{'\n'}{dbgFrame || 'screen: no message yet'}</div>}
    </>
  );
}

createRoot(document.getElementById('root')!).render(<ErrorBoundary label="shell"><App /></ErrorBoundary>);
