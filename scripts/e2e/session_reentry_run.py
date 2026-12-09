"""공동세션 예약·알림 이후 재진입: 홈 배너와 프로젝트 '이어서 하기'가 알림·다이얼을 거치지 않고 바로 공동세션 방으로 들어가는지 확인한다.
A 예약 직후 홈 배너 표시 / B 프로젝트 > 이어서 하기 → 세션 방(session_room_opened 기록) / C 방에서 나온 뒤 배너로 다시 입장.
사전 준비·실행은 intervention_run.py 와 같다(VITE_UT_MODE=1 VITE_UT_RECORDING=1 빌드, ut-dev-server). python3 scripts/e2e/session_reentry_run.py
"""
import sys, json, asyncio, os, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from h import *
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
KEY = 'plotto-intervention-progress-v1'
FAILS = []
def check(name, ok, info=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{info}]' if info else ''))
    if not ok: FAILS.append(name)
def evs():
    p = os.path.join(ROOT, '.ut-data', 'events.json')
    return json.load(open(p)) if os.path.exists(p) else []

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--use-fake-device-for-media-stream', '--auto-accept-this-tab-capture'])
        ctx = await b.new_context(viewport={'width': 430, 'height': 900})
        pg = await ctx.new_page()
        pg.on('pageerror', lambda e: print('PAGEERR', str(e)[:200]))
        await pg.goto('http://localhost:4180/?k=local-key&ut-reset=1'); await pg.wait_for_timeout(1500)
        await pg.get_by_text('동의하고 계속하기').click(); await pg.get_by_text('동의하지 않고 계속하기').click()
        await pg.get_by_text('동의하고 화면 공유 선택하기').click(); await pg.wait_for_timeout(2500)
        await pg.get_by_role('button', name='시작하기').click(); await pg.wait_for_timeout(3000)
        await panel(pg, False); await onboard(pg); await pg.wait_for_timeout(2500); await panel(pg, True)
        await pg.get_by_role('button', name='태스크 1 시작하기').click(); await pg.wait_for_timeout(3000)
        # T01~T03 는 건너뛰고 T04 시작 상태(report_resumable)로 — 이 스크립트는 T04 경로 B 를 본다(v3: T01 만 서술형 문항이 있다)
        for i in range(3):
            await skip(pg); await feedback(pg, 3, '건너뜀' if i == 0 else ''); await pg.wait_for_timeout(1500)
        await panel(pg, False)
        A = app(pg)
        FR = lambda: frame_by(pg, 'mobile.html')
        url = lambda: (FR().url if FR() else '')
        text = lambda: FR().evaluate("document.body.innerText.replace(/\\s+/g,' ')")
        store = lambda: FR().evaluate(f"sessionStorage.getItem('{KEY}')")
        async def to_project():
            for _ in range(6):
                if 'flow=project' in url(): return
                tab = A.get_by_role('button', name='프로젝트', exact=True)
                if await tab.count(): await tab.first.click(); await pg.wait_for_timeout(2500); continue
                await A.get_by_role('button', name='뒤로가기').last.click(); await pg.wait_for_timeout(1200)
        async def resume():
            await to_project(); await A.get_by_role('button', name='이어서 하기').click(); await pg.wait_for_timeout(1500)


        await resume()
        await FR().evaluate("document.querySelector('textarea').focus()"); await pg.wait_for_timeout(500)
        await FR().evaluate("[...document.querySelectorAll('.keyboard button')].find(b=>b.textContent.trim()==='보내기').click()")
        for _ in range(60):
            if 'flow=proposal' in url(): break
            await pg.wait_for_timeout(250)
        await pg.wait_for_timeout(4000)
        async def clickname(n):
            try: await A.get_by_role('button', name=n, exact=True).first.click(timeout=3000); return True
            except Exception: return False
        for i in range(14):
            bts=[x.split(' #')[0] for x in await visible_buttons(FR())]
            print('  step', i, url()[-30:], bts[:5])
            if 'flow=session' in url(): break
            for n in ('이 내용으로 확정','세션 이어서 보기','초대 문안 확정','메세지 보내기','다음','공동세션 하러가기'):
                if n in bts and await clickname(n): break
            await pg.wait_for_timeout(2000)
        await pg.wait_for_timeout(4500)
        print('SESSION notice dialog:', await FR().evaluate("!!document.querySelector('dialog[open]')"))
        print('postpone', await FR().evaluate("(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.innerText.includes('일정 미루기')); if(!b) return false; b.click(); return true})()")); await pg.wait_for_timeout(800)
        await panel(pg, False)
        await A.get_by_role('button', name='홈', exact=True).first.click(); await pg.wait_for_timeout(2500)
        print('now at', url()[-30:])
        async def dial_state():
            if await A.get_by_text('브리핑 확인하기').count(): await A.get_by_text('브리핑 확인하기').click(); await pg.wait_for_timeout(2500)
            t=await text(); bts=[x.split(' #')[0] for x in await visible_buttons(FR())]
            return t[:160], bts[:12]
        banner=lambda: FR().evaluate("!![...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||'').includes('공동세션 하러가기'))")
        room=lambda: FR().evaluate("!!document.querySelector('button[aria-label=\"세션 메뉴 열기\"]')")
        marks=lambda: len([x for x in json.load(open(os.path.join(ROOT, '.ut-data', 'events.json'))) if x['event']=='ut_app_event' and (x.get('props') or {}).get('name')=='session_room_opened'])
        print('A banner right after reservation (no wait):', await banner(), '| marks', marks())
        # 경로 1: 프로젝트 > 이어서 하기 → 바로 공동세션 방
        await A.get_by_role('button', name='프로젝트', exact=True).first.click(); await pg.wait_for_timeout(2500)
        print('B project screen:', url()[-34:])
        await A.get_by_role('button', name='이어서 하기').click(); await pg.wait_for_timeout(2500)
        print('B after 이어서 하기:', url()[-40:], '| dialog:', await FR().evaluate("!!document.querySelector('dialog[open]')"), '| in room:', await room(), '| marks', marks())
        # 방에서 나온 뒤(완료 처리 없이 브라우저 뒤로) 홈 배너 경로
        for _ in range(3):
            try: await pg.go_back(wait_until='commit', timeout=4000)
            except Exception: pass
            await pg.wait_for_timeout(1800)
            if 'flow=briefing' in url(): break
            if 'flow=session' in url() and not await room():
                try: await A.get_by_role('button', name='홈', exact=True).first.click()
                except Exception: pass
                await pg.wait_for_timeout(2200)
        print('C back at:', url()[-34:], '| banner:', await banner())
        await pg.screenshot(path='/tmp/banner.png')
        if await banner():
            await FR().evaluate("[...document.querySelectorAll('button')].find(b=>(b.getAttribute('aria-label')||'').includes('공동세션 하러가기')).click()"); await pg.wait_for_timeout(2500)
            print('C after banner tap:', url()[-40:], '| dialog:', await FR().evaluate("!!document.querySelector('dialog[open]')"), '| in room:', await room(), '| marks', marks())
        await pg.screenshot(path='/tmp/reentry.png')
        await b.close()
asyncio.run(main())
