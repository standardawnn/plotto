"""UT v2 실제 행동 연속 수행 e2e (건너뛰기·강제 성공 없음, 로컬 개발 서버 전용).
사전 준비(저장소 루트에서):
  VITE_UT_MODE=1 VITE_UT_RECORDING=1 npx vite build
  UT_RECORDING_ENABLED=1 UT_LINK_KEYS=local-key npx tsx scripts/ut-dev-server.ts    # http://localhost:4180
실행: python3 scripts/e2e/real_run.py        (NORELOAD=1: T04 직전 재접속 시험 생략 → 녹화가 끊기지 않는 연속 수행)
Chrome 경로는 /usr/bin/google-chrome 로 고정(환경에 맞게 수정). 각 태스크는 홈 또는 직전 태스크가 끝난 화면에서 시작하고,
화면 캡처는 docs/ut/guide/ 에 PNG 로 저장한다(문서에는 JPG 로 줄여 둠). 끝나면 npx tsx scripts/ut-verdicts.ts 로 서버 판정을 본다.
"""
import sys, json, asyncio, os
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from h import *
async def B(pg): return [x for x in await btns(pg) if x]
ROOT=os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..'))
G=os.path.join(ROOT,'docs','ut','guide')+'/'
async def S(pg,name): await pg.screenshot(path=G+name+'.png')
NAV=[]
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox','--use-fake-ui-for-media-stream','--auto-select-desktop-capture-source=Entire screen','--use-fake-device-for-media-stream','--auto-accept-this-tab-capture'])
        ctx = await b.new_context(viewport={'width':1280,'height':900})
        await ctx.add_init_script("if(window===window.top){try{sessionStorage.setItem('probe_loads',String(+(sessionStorage.getItem('probe_loads')||0)+1))}catch(e){}}")
        pg = await ctx.new_page()
        pg.on('framenavigated', lambda f: NAV.append(f.url.split('localhost:4180')[-1][:60]) if f.parent_frame else None)
        async def _resp(r):
            try:
                if '/api/' in r.url and r.status>=400: print('HTTP', r.status, r.url[-60:], (await r.text())[:300])
            except Exception: pass
        pg.on('response', lambda r: asyncio.ensure_future(_resp(r)))
        pg.on('requestfailed', lambda r: print('REQFAIL', r.url[-50:], r.failure, len(r.post_data or '')))
        pg.on('console', lambda m: print('CONSOLE', m.type, m.text[:200]) if m.type in ('error','warning') else None)
        pg.on('pageerror', lambda e: print('PAGEERR', str(e)[:200]))
        POSTS=[]
        pg.on('request', lambda r: POSTS.append((r.url.split('/api/')[-1][:30], __import__('time').strftime('%H:%M:%S'))) if '/api/ut/events' in r.url else None)
        pg.on('dialog', lambda d: asyncio.ensure_future(d.dismiss()))
        await pg.goto('http://localhost:4180/?k=local-key&ut-reset=1'); await pg.wait_for_timeout(1500)
        await pg.get_by_text('동의하고 계속하기').click(); await pg.get_by_text('동의하지 않고 계속하기').click()
        await pg.get_by_text('동의하고 화면 공유 선택하기').click(); await pg.wait_for_timeout(2500)
        await pg.get_by_role('button', name='시작하기').click(); await pg.wait_for_timeout(3000)
        await panel(pg, False); await onboard(pg); await pg.wait_for_timeout(2500); await panel(pg, True)
        await pg.get_by_role('button', name='첫 번째 태스크 시작').click(); await pg.wait_for_timeout(3000)
        A = app(pg)
        async def click(label, shot_name=None, role=True, exact=False, wait=2200, last=False):
            await panel(pg, False)
            loc = A.get_by_role('button', name=label, exact=exact) if role else A.get_by_text(label)
            loc = loc.last if last else loc.first
            await loc.click(); await pg.wait_for_timeout(wait)
            if shot_name: await S(pg, shot_name)
            print(f'  click "{label}" ->', (await B(pg))[:8])
        async def done(ans, diff=3, name='완료했어요'):
            await claim(pg, name); await feedback(pg, diff, ans); await pg.wait_for_timeout(3200)
        async def verdict(tag):
            await pg.wait_for_timeout(500)
            ev=json.load(open(os.path.join(ROOT,'.ut-data','events.json')))
            g=[x.get('task_id') for x in ev if x['event']=='ut_task_goal_reached']
            print(f'## {tag}: goals reached so far = {g}; shell loads={await pg.evaluate("sessionStorage.getItem(\'probe_loads\')")}; iframe navs={len(NAV)}')
        # ---- T01
        await panel(pg, False); await S(pg,'t01-00-start')
        await click('브리핑 확인하기','t01-01-briefing',role=False)
        await A.get_by_text('수정 기획안 확인').first.click(); await pg.wait_for_timeout(2000); await S(pg,'t01-02-card')
        await A.get_by_text('수정 기획안 확인').first.click(); await pg.wait_for_timeout(2000); await S(pg,'t01-03-detail')
        await A.get_by_text('수정 제안 3개 비교하기').click(); await pg.wait_for_timeout(2500); await S(pg,'t01-04-compare')
        await A.locator('.revision-indicator').first.click(); await pg.wait_for_timeout(1500); await S(pg,'t01-05-one-opinion-open')
        await done('서비스 목표가 바뀌어서 사례의 선택 이유와 비교 결과를 콘텐츠 기획에 활용하도록 바뀌었어요')
        await verdict('T01 done')
        # ---- T02
        await panel(pg, False); await S(pg,'t02-00-start'); print('T02 start', (await B(pg))[:6])
        await A.get_by_role('button', name='브리핑 확인하기').first.click(); await pg.wait_for_timeout(2500); await S(pg,'t02-01-briefing')
        for i in (1,2):
            if await A.get_by_text('수정 제안 3개 비교하기').count(): break
            await A.get_by_text('수정 기획안 확인').first.click(); await pg.wait_for_timeout(2000)
        await S(pg,'t02-02-detail')
        await A.get_by_text('수정 제안 3개 비교하기').click(); await pg.wait_for_timeout(2500); await S(pg,'t02-03-review')
        await A.locator('.revision-finish').click(); await pg.wait_for_timeout(1500); await S(pg,'t02-04-saving')
        await pg.wait_for_timeout(4500); await S(pg,'t02-05-share'); print('T02 share', (await B(pg))[4:12])
        await A.get_by_role('button', name='공유하기', exact=True).last.click(); await pg.wait_for_timeout(3500); await S(pg,'t02-06-shared')
        await done(''); await verdict('T02 done')
        # ---- T03
        await panel(pg, False); await S(pg,'t03-00-start')
        for i in range(6):
            if await A.get_by_text('브리핑 확인하기').count(): break
            await A.get_by_role('button', name='뒤로가기').last.click(); await pg.wait_for_timeout(1500)
        await A.get_by_text('브리핑 확인하기').click(); await pg.wait_for_timeout(2200); await S(pg,'t03-01-briefing')
        for i in (1,2):
            if await A.get_by_role('button', name='이어서 하기').count(): break
            await A.get_by_text('기업분석 보고서 작성').first.click(); await pg.wait_for_timeout(2000)
        await S(pg,'t03-02-card')
        await A.get_by_role('button', name='이어서 하기').click(); await pg.wait_for_timeout(2500); await S(pg,'t03-03-report')
        await done(''); await verdict('T03 done')
        # ---- reconnect check (T04 start)
        before=await pg.locator('.ut-quest').inner_text()
        if not os.environ.get('NORELOAD'): await pg.reload(); await pg.wait_for_timeout(4000)
        print('RECONNECT: panel after reload =', (await pg.locator('.ut-quest').inner_text())[:90].replace('\n',' '))
        await panel(pg, False)
        # ---- T04
        await S(pg,'t04-00-start'); print('T04 start', (await B(pg))[:6])
        if await A.get_by_text('브리핑 확인하기').count():   # 재접속(새로고침)으로 앱이 홈에서 다시 열린 경우: 보고서 AI 대화로 다시 들어간다
            await A.get_by_text('브리핑 확인하기').click(); await pg.wait_for_timeout(2200)
            for i in (1,2):
                if await A.get_by_role('button', name='이어서 하기').count(): break
                await A.get_by_text('기업분석 보고서 작성').first.click(); await pg.wait_for_timeout(2000)
            await A.get_by_role('button', name='이어서 하기').click(); await pg.wait_for_timeout(2500); await S(pg,'t04-00b-after-reconnect-resume')
        for i in range(2):
            chips = await A.locator('button').all_inner_texts()
            first = [c for c in chips if len(c)>12 and '보내기' not in c][0]
            await A.get_by_role('button',name=first[:20]).first.click(); await pg.wait_for_timeout(400)
            await A.get_by_role('button',name='보내기').click(); await pg.wait_for_timeout(5500); await S(pg,f't04-0{i+1}-send')
        await pg.wait_for_timeout(3500); await S(pg,'t04-03-proposal'); print('T04 proposal', (await B(pg))[:8])
        await done('태훈이 전달한 조사 자료의 사례 출처를 확인할 수 있게 공동세션을 제안해 줘서, 보고서 사례 작성에 도움이 될 것 같아요', 3)
        await verdict('T04 done')
        # ---- T05
        await panel(pg, False); await S(pg,'t05-00-start'); print('T05 start', (await B(pg))[:8])
        names=('공동세션 하러가기','다음','이 내용으로 확정','초대 문안 확정','메세지 보내기','확인','공동세션 입장하기','세션 입장하기','입장하기')
        for i in range(14):
            fr = frame_by(pg,'mobile.html'); url=fr.url if fr else ''
            if 'flow=session' in url: break
            bts=[x.split(' #')[0] for x in await visible_buttons(fr)]
            nxt=[x for x in bts if x in names]
            if not nxt: await pg.wait_for_timeout(2500); continue
            await panel(pg, False); await A.get_by_role('button', name=nxt[0], exact=True).first.click(); await pg.wait_for_timeout(3000); await S(pg,f't05-{i+1:02d}-{nxt[0][:6]}'); print('  T05 click', nxt[0], '->', url[-40:])
        fr = frame_by(pg,'mobile.html')
        print('  T05 url after loop:', fr.url[-50:], (await B(pg))[:4])
        GO = fr.locator('button:has-text("공동세션 하러가기"), [aria-label*="공동세션 하러가기"], [role=button]:has-text("공동세션 하러가기")')
        await pg.wait_for_timeout(6000); await panel(pg, False)
        if True:
            await panel(pg, False); await S(pg,'t05-90-home-after-booking'); print('  T05 home after booking', (await B(pg))[:10])
            await GO.first.click(); await pg.wait_for_timeout(3500); await S(pg,'t05-91-session-room'); print('  T05 click 공동세션 하러가기 (home) ->', frame_by(pg,'mobile.html').url[-40:])
        await pg.wait_for_timeout(2500); await S(pg,'t05-99-session-room'); print('T05 end', (await B(pg))[:8])
        await done(''); await verdict('T05 done')
        # ---- T06
        await panel(pg, False); await S(pg,'t06-00-start'); print('T06 start', (await B(pg))[:10], frame_by(pg,'mobile.html').url[-40:])
        print('T06 buttons ALL', await B(pg))
        await S(pg,'t06-00b')
        await A.get_by_text('브리핑 확인하기').click(); await pg.wait_for_timeout(2500); await S(pg,'t06-01-briefing')
        BR = A.locator('button:has-text("브리핑 보기"), [aria-label*="브리핑 보기"]')
        for i in (1,2):
            if await BR.count(): break
            await A.get_by_text('기업분석 보고서 작성').first.click(); await pg.wait_for_timeout(2000)
        await S(pg,'t06-02-extra-card'); print('T06 detail', (await B(pg))[:10])
        await BR.first.click(); await pg.wait_for_timeout(3000); await S(pg,'t06-03-after-briefing-view'); print('T06 after 브리핑 보기', (await B(pg))[:12])
        await done('결정: 기업별 AI 협업 서비스 사례를 중심으로 분석하기로 했고, 할 일: 논의한 내용을 기업분석 보고서에 반영하기', 3); await verdict('T06 done')
        await pg.wait_for_timeout(1500); await S(pg,'t07-00-survey'); print('SURVEY', (await pg.locator('.ut-quest').inner_text())[:300].replace('\n',' '))
        sc = pg.locator('.ut-scale')
        n = await sc.count(); print('SURVEY scales', n)
        for i in range(n): await sc.nth(i).locator('button').nth(2).click()
        tx = pg.locator('.ut-quest textarea')
        for i in range(await tx.count()): await tx.nth(i).fill('테스트 응답')
        print('SURVEY buttons', await pg.locator('.ut-quest button:visible').all_inner_texts())
        await S(pg,'t07-01-survey-filled')
        sub = pg.locator('.ut-quest button.ut-primary').last
        print('SURVEY submit label', await sub.inner_text()); await sub.click(); await pg.wait_for_timeout(3500); await S(pg,'t07-02-survey-done')
        info = await pg.evaluate('''()=>{const o={};for(const k of Object.keys(localStorage)){if(/outbox/i.test(k)){try{const a=JSON.parse(localStorage.getItem(k));o[k]=a.map(e=>[e.seq,e.event,JSON.stringify(e).length]);}catch(e){o[k]='x'}}}return o}''')
        for k,v in info.items(): print('OUTBOX', k, v if isinstance(v,str) else sorted(v,key=lambda x:-x[2])[:5], len(v))
        mf = await pg.evaluate('''async()=>{const a=JSON.parse(localStorage.getItem('ut.plotto.outbox.v1')); const st=JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>/^ut\\.plotto\\.state/.test(k))||'x')||'{}'); const t0=Date.now(); try{const r=await fetch('/api/ut/events',{method:'POST',headers:{'content-type':'application/json','x-ut-key':st.linkKey||'local-key'},body:JSON.stringify({events:a.slice(0,50)})}); return [r.status,(await r.text()).slice(0,300),Date.now()-t0, Object.keys(localStorage).filter(k=>k.startsWith('ut.'))]}catch(e){return ['ERR',String(e),Date.now()-t0]}}''')
        print('MANUAL', mf)
        print('POSTS', len(POSTS), POSTS[-4:], __import__('time').strftime('%H:%M:%S'))
        print('PANELFULL', (await pg.locator('.ut-quest').inner_text()).replace(chr(10),' ')[:700])
        for _ in range(12):
            tx2 = await pg.locator('.ut-quest').inner_text()
            if '서버에 저장된 것을 확인했어요' in tx2: break
            await pg.wait_for_timeout(8000)
            rb = pg.get_by_role('button', name='다시 확인하기')
            if await rb.count(): await rb.first.click(); await pg.wait_for_timeout(2500)
        print('AFTER SURVEY', (await pg.locator('.ut-quest').inner_text())[:200].replace('\n',' '))
        await pg.wait_for_timeout(2000)
        await b.close()
asyncio.run(main())
