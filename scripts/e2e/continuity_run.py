"""UT v3 연속 수행 e2e: 최초 접속 → 동의 → 준비 → T01~T05 → 사후 설문 → 서버 저장 확인을 한 세션에서 이어서 수행한다(건너뛰기·강제 성공 없음).
각 태스크 전환(완료 응답 → 난이도 → 다음 태스크) 직전·직후에 앱 iframe 의 주소·화면 기록 상태·열어 둔 화면·스크롤·reload 여부를 비교해 출력한다.
사전 준비(저장소 루트에서):
  VITE_UT_MODE=1 npx vite build
  UT_LINK_KEYS=local-key npx tsx scripts/ut-dev-server.ts      # http://localhost:4180
실행: python3 scripts/e2e/continuity_run.py [normal|fail]
  normal : T01~T05 를 실제 행동으로 모두 성공
  exit   : T04 에서 세션 방을 직접 나온 뒤 T05 로(세션 종료를 앱이 스스로 기록한 경우)
  fail   : T01 은 일부만, T02 는 저장만 하고 공유하지 않은 채 다음으로(실패 후 다음 단계 진행), 이후 가능한 만큼 수행
"""
import sys, json, asyncio, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from h import *
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
MODE = sys.argv[1] if len(sys.argv) > 1 else 'normal'
NAV = []
REPORT = []

def evs():
    p = os.path.join(ROOT, '.ut-data', 'events.json')
    return json.load(open(p)) if os.path.exists(p) else []

PROBE_JS = """()=>{const st=(history.state&&history.state.plottoNav)||{};
 const sc=[...document.querySelectorAll('*')].filter(e=>e.scrollTop>0&&e.scrollHeight>e.clientHeight+4).map(e=>(e.className&&e.className.toString().slice(0,24)||e.tagName)+':'+Math.round(e.scrollTop)).slice(0,3);
 return {url:location.pathname+location.search.replace(/[?&]ut_fresh=\\d+/,''), fresh:/ut_fresh/.test(location.search), mark:window.__probe||null, nav:JSON.stringify(st), scroll:sc,
  text:document.body.innerText.replace(/\\s+/g,' ').slice(0,70), review:Object.keys(localStorage).filter(k=>k.includes(':review:')).map(k=>{try{const v=JSON.parse(localStorage.getItem(k));return v.reviewed.filter(Boolean).length+'/'+v.reviewed.length+(v.completedAt?'C':'')}catch(e){return '?'}}).join(','),
  journey:sessionStorage.getItem('plotto-journey')||'', work:sessionStorage.getItem('plotto-work-status-v1')||''}}"""

async def probe(pg):
    fr = frame_by(pg, 'mobile.html')
    if not fr: return {'url': '(앱 없음)'}
    return await fr.evaluate(PROBE_JS)

async def mark(pg, name):
    fr = frame_by(pg, 'mobile.html')
    await fr.evaluate("n=>{window.__probe=n}", name)

def started(task):
    return [e for e in evs() if e['event'] == 'ut_task_started' and e.get('task_id') == task][-1:]

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--use-fake-device-for-media-stream', '--auto-accept-this-tab-capture'])
        ctx = await b.new_context(viewport={'width': 430, 'height': 900})
        await ctx.add_init_script("if(window===window.top){try{sessionStorage.setItem('probe_loads',String(+(sessionStorage.getItem('probe_loads')||0)+1))}catch(e){}}")
        pg = await ctx.new_page()
        pg.on('framenavigated', lambda f: NAV.append(f.url.split('localhost:4180')[-1][:70]) if f.parent_frame else None)
        pg.on('pageerror', lambda e: print('PAGEERR', str(e)[:200]))
        pg.on('dialog', lambda d: asyncio.ensure_future(d.dismiss()))
        await pg.goto('http://localhost:4180/?k=local-key&ut-reset=1'); await pg.wait_for_timeout(1500)
        await pg.get_by_text('동의하고 계속하기').click(); await pg.get_by_text('동의하지 않고 계속하기').click()
        await pg.get_by_text('동의하고 화면 공유 선택하기').click(); await pg.wait_for_timeout(2500)
        await pg.get_by_role('button', name='시작하기').click(); await pg.wait_for_timeout(3000)
        await panel(pg, False); await onboard(pg); await pg.wait_for_timeout(2500); await panel(pg, True)
        await pg.get_by_role('button', name='태스크 1 시작하기').click(); await pg.wait_for_timeout(3000)
        A = app(pg)

        async def transition(task, answer='', diff=3):
            """완료 응답 → 난이도 → 다음 태스크. 직전·직후 앱 상태를 비교한다."""
            await mark(pg, f'before-{task}')
            before = await probe(pg); n0 = len(NAV)
            await claim(pg, '완료했어요'); await feedback(pg, diff, answer); await pg.wait_for_timeout(2500)
            after = await probe(pg)
            st = started(next_id(task))
            props = st[0]['props'] if st else {}
            same_doc = after.get('mark') == f'before-{task}'
            row = {'transition': f'{task}→{next_id(task)}', 'iframe_reloaded': not same_doc, 'navs_during': NAV[n0:], 'before': before, 'after': after,
                   'start_mode': props.get('start_mode'), 'carried_loc': props.get('carried_loc'), 'simulated': props.get('simulated')}
            REPORT.append(row)
            print(f"\n## 전환 {row['transition']}: reload={row['iframe_reloaded']} start_mode={row['start_mode']} carried={row['carried_loc']} simulated={row['simulated']}")
            for k in ('url', 'nav', 'scroll', 'text', 'review', 'journey', 'work'):
                print(f'   {k:8} 직전={str(before.get(k))[:110]!r}\n   {"":8} 직후={str(after.get(k))[:110]!r}')
            await panel(pg, False)
            return row

        def next_id(t): return f'T0{int(t[1:]) + 1}'
        async def verdict(tag):
            g = [x.get('task_id') for x in evs() if x['event'] == 'ut_task_goal_reached']
            print(f'## {tag}: goal_reached so far = {g}')

        # ---------------- T01 (홈에서 시작)
        await panel(pg, False)
        print('T01 start', await probe(pg))
        await A.get_by_text('브리핑 확인하기').click(); await pg.wait_for_timeout(2200)
        await A.get_by_text('수정 기획안 확인').first.click(); await pg.wait_for_timeout(2000)
        await A.get_by_text('수정 기획안 확인').first.click(); await pg.wait_for_timeout(2000)
        await A.get_by_text('수정 제안 3개 비교하기').click(); await pg.wait_for_timeout(2500)
        await A.locator('.revision-indicator').first.click(); await pg.wait_for_timeout(1500)
        # 스크롤 위치를 만들어 두고 전환 후에도 같은지 비교한다
        await frame_by(pg, 'mobile.html').evaluate("()=>{const e=[...document.querySelectorAll('*')].find(x=>x.scrollHeight>x.clientHeight+80&&/auto|scroll/.test(getComputedStyle(x).overflowY));if(e)e.scrollTop=60}")
        await verdict('T01 수행 후')
        await transition('T01', '서비스 목표가 바뀌어서 사례의 선택 이유와 비교 결과를 콘텐츠 기획에 활용하도록 바뀌었어요')

        # ---------------- T02 (기획안 확인 화면·검토 상태 유지)
        print('T02 start buttons', (await btns(pg))[:6])
        await A.locator('.revision-finish').click(); await pg.wait_for_timeout(1200)
        if await A.get_by_role('button', name='수정 끝내기').count():
            await A.get_by_role('button', name='수정 끝내기').click(); await pg.wait_for_timeout(1500)
        await pg.wait_for_timeout(4500)
        if MODE == 'fail':
            print('FAIL 모드: 공유하지 않고 T02 를 마친다')
        else:
            await A.get_by_role('button', name='공유하기', exact=True).last.click(); await pg.wait_for_timeout(3800)
        await verdict('T02 수행 후')
        await transition('T02')

        # ---------------- T03 (공유 후 앱 화면 그대로. 중단된 보고서 작업 찾기)
        print('T03 start', (await probe(pg))['text'])
        # 사용자는 지금 화면(공유를 마친 브리핑)에서 중단된 보고서 작업을 찾는다. 안 보이면 한 단계씩 뒤로 간다.
        async def try_click(loc, ms=1500):
            try: await loc.click(timeout=ms); return True
            except Exception: return False
        for i in range(8):
            if await A.get_by_role('button', name='이어서 하기').count(): break
            if await try_click(A.get_by_text('기업분석 보고서 작성').first): await pg.wait_for_timeout(2000); continue
            if await try_click(A.get_by_text('브리핑 확인하기')): await pg.wait_for_timeout(2200); continue
            await A.get_by_role('button', name='뒤로가기').last.click(); await pg.wait_for_timeout(1200)
        await A.get_by_role('button', name='이어서 하기').click(); await pg.wait_for_timeout(2500)
        await verdict('T03 수행 후')
        await transition('T03')

        # ---------------- T04 (열어 둔 AI 대화 그대로. 도움 요청 → 태훈과 예약 → 세션 입장)
        print('T04 start', (await probe(pg))['text'])
        for i in range(2):
            chips = await A.locator('button').all_inner_texts()
            first = [c for c in chips if len(c) > 12 and '보내기' not in c][0]
            await A.get_by_role('button', name=first[:20]).first.click(); await pg.wait_for_timeout(400)
            await A.get_by_role('button', name='보내기').click(); await pg.wait_for_timeout(5500)
        await pg.wait_for_timeout(4500)   # 제안 시트가 자동으로 열리고 3초 이상 머문다
        names = ('공동세션 하러가기', '다음', '이 내용으로 확정', '초대 문안 확정', '메세지 보내기', '확인', '공동세션 입장하기', '세션 입장하기', '입장하기')
        for i in range(16):
            fr = frame_by(pg, 'mobile.html'); url = fr.url if fr else ''
            if 'flow=session' in url: break
            bts = [x.split(' #')[0] for x in await visible_buttons(fr)]
            nxt = [x for x in bts if x in names]
            if not nxt: await pg.wait_for_timeout(2500); continue
            await panel(pg, False); await A.get_by_role('button', name=nxt[0], exact=True).first.click(); await pg.wait_for_timeout(3000)
            print('  T04 click', nxt[0], '->', url[-40:])
        await pg.wait_for_timeout(6000); await panel(pg, False)
        fr = frame_by(pg, 'mobile.html')
        if 'flow=session' not in fr.url:
            GO = fr.locator('button:has-text("공동세션 하러가기"), [aria-label*="공동세션 하러가기"], [role=button]:has-text("공동세션 하러가기")')
            if await GO.count(): await GO.first.click(); await pg.wait_for_timeout(3500)
        print('T04 after booking url', frame_by(pg, 'mobile.html').url[-40:], (await btns(pg))[:10])
        # 예약 직후 세션 알림 화면에서 입장 가능 시각(약 10초 뒤)이 될 때까지 기다린 뒤 방에 들어간다
        for i in range(8):
            if 'session_room_opened' in json.dumps(evs()[-40:], ensure_ascii=False): break
            fr = frame_by(pg, 'mobile.html')
            bts = [x.split(' #')[0] for x in await visible_buttons(fr)]
            ent = [x for x in bts if '입장' in x or '공동세션 하러가기' in x or '세션 시작' in x]
            if ent:
                await panel(pg, False); await A.get_by_role('button', name=ent[0], exact=True).first.click(); await pg.wait_for_timeout(3500); print('  T04 click', ent[0]); continue
            await pg.wait_for_timeout(3000)
        print('T04 end url', frame_by(pg, 'mobile.html').url[-40:], (await btns(pg))[:8])
        await verdict('T04 수행 후')
        if MODE == 'exit':
            # 참여자가 세션 방에서 직접 나온 경우: 앱이 세션 종료를 스스로 기록하므로 시뮬레이션 없이 시작해야 한다
            await panel(pg, False); await A.get_by_role('button', name='홈으로 돌아가기').first.click(); await pg.wait_for_timeout(4000)
            print('세션 방에서 직접 나옴 →', (await probe(pg))['url'], (await probe(pg))['journey'][:120])
        await transition('T04')

        # ---------------- T05 (공동세션 종료 후 홈에서 시작: 시나리오 전환)
        print('T05 start', (await probe(pg))['url'], (await btns(pg))[:8])
        await A.get_by_text('브리핑 확인하기').click(); await pg.wait_for_timeout(2500)
        BR = A.locator('button:has-text("브리핑 보기"), [aria-label*="브리핑 보기"]')
        for i in (1, 2):
            if await BR.count(): break
            await A.get_by_text('기업분석 보고서 작성').first.click(); await pg.wait_for_timeout(2000)
        await BR.first.click(); await pg.wait_for_timeout(3000)
        await verdict('T05 수행 후')
        await claim(pg, '완료했어요'); await feedback(pg, 3, '결정: 기업별 AI 협업 서비스 사례를 중심으로 분석하기로 했고, 할 일: 논의한 내용을 기업분석 보고서에 반영하기')
        await pg.wait_for_timeout(1500)
        # ---------------- 사후 설문
        sc = pg.locator('.ut-scale')
        for i in range(await sc.count()): await sc.nth(i).locator('button').nth(2).click()
        tx = pg.locator('.ut-quest textarea')
        for i in range(await tx.count()): await tx.nth(i).fill('테스트 응답')
        await pg.locator('.ut-quest button.ut-primary').last.click(); await pg.wait_for_timeout(3500)
        for _ in range(12):
            t2 = await pg.locator('.ut-quest').inner_text()
            if '서버에 저장된 것을 확인했어요' in t2: break
            await pg.wait_for_timeout(5000)
            rb = pg.get_by_role('button', name='다시 확인하기')
            if await rb.count(): await rb.first.click(); await pg.wait_for_timeout(2500)
        print('\nAFTER SURVEY:', (await pg.locator('.ut-quest').inner_text())[:120].replace('\n', ' '))
        goals = [x.get('task_id') for x in evs() if x['event'] == 'ut_task_goal_reached']
        resets = [(x.get('task_id'), x['props'].get('reason'), x['props'].get('forced'), x['props'].get('changes')) for x in evs() if x['event'] == 'ut_state_reset']
        print('GOALS', goals); print('RESETS', resets)
        print('TOP loads', await pg.evaluate("sessionStorage.getItem('probe_loads')"))
        json.dump(REPORT, open(f'/tmp/continuity_{MODE}.json', 'w'), ensure_ascii=False, indent=1)
        await b.close()
asyncio.run(main())
