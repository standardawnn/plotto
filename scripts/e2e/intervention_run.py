"""UT v3 TASK 04 경로 B(프로젝트 화면 > 이어서 하기 > AI 개입 > 공동세션 제안) e2e.
검증: 첫 진입 소요 시간·생성 중 표시·중복 전송 방지 / 응답 중 이탈 후 재진입(같은 진행 상태) / 완료 후 재진입(재생·자동 이동 반복 없음, 직접 이동 버튼) /
      제안 패널이 펼쳐진 뒤에만 확인으로 기록 / 같은 세션에서 T04 를 끝까지 마치고 T05 로 이어가기.
사전 준비(저장소 루트): VITE_UT_MODE=1 VITE_UT_RECORDING=1 npx vite build ; UT_RECORDING_ENABLED=1 UT_LINK_KEYS=local-key npx tsx scripts/ut-dev-server.ts
실행: python3 scripts/e2e/intervention_run.py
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

        # ---- 1. 첫 진입
        await resume()
        check('1a 이어서 하기 → AI 개입 진입', 'flow=intervention' in url(), url()[-40:])
        check('1b 진행 기록 없음(처음)', await store() is None)
        await FR().evaluate("document.querySelector('textarea').focus()"); await pg.wait_for_timeout(500)
        # 입력 연출이 끝나기 전에 바로 보낸다(한 번에 전송되어야 함)
        t0 = time.time()
        await FR().evaluate("[...document.querySelectorAll('.keyboard button')].find(b=>b.textContent.trim()==='보내기').click()")
        await pg.wait_for_timeout(250)
        s1 = await store()
        check('1c 전송 즉시 진행 기록 저장(한 번에 전송)', s1 is not None, s1)
        # 중복 전송 시도: Enter, 보내기 버튼 연타, 입력창 탭
        await FR().evaluate("""()=>{const t=document.querySelector('textarea'); t.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
          document.querySelectorAll('button[aria-label=보내기],.keyboard button').forEach(b=>{b.click();b.click()}); t.click(); t.focus()}""")
        await pg.wait_for_timeout(300)
        check('1d 중복 전송해도 전송 시각 불변', await store() == s1, await store())
        tx = await FR().evaluate("(()=>{const t=document.querySelector('textarea');return {dis:t.disabled,ph:t.placeholder,val:t.value}})()")
        check('1e 응답 중 입력창 잠김·안내 문구', tx['dis'] and '응답하는 중' in tx['ph'], str(tx))
        txt = await text()
        check('1f 생성 중 상태 문구 표시', '답변을 만들고 있어요' in txt or '답변을 정리하고 있어요' in txt or '제안을 준비하고 있어요' in txt, txt[-120:])
        check('1g 입력 키보드가 다시 뜨지 않음', await FR().evaluate("!document.querySelector('.keyboard')"))
        await pg.screenshot(path='/tmp/iv_sent.png')

        # ---- 2. 응답 중 이탈(전송 후 약 2초) → 재진입
        await pg.wait_for_timeout(max(0, 2.0 - (time.time() - t0)) * 1000)
        mid = await text()
        await A.get_by_role('button', name='뒤로 가기').click(); await pg.wait_for_timeout(1500)
        check('2a 응답 중 뒤로 → 프로젝트 화면', 'flow=project' in url(), url()[-30:])
        check('2b 이탈해도 진행 기록 유지', await store() == s1)
        await A.get_by_role('button', name='이어서 하기').click(); await pg.wait_for_timeout(700)
        txt = await text()
        check('2c 재진입: 처음 화면부터 다시 재생하지 않음', '태훈님이 조사한 AI 서비스 사례를 요약했어요' not in txt and await FR().evaluate("!document.querySelector('.keyboard')"), txt[:80])
        check('2d 재진입: 같은 질문 진행 기록', await store() == s1)
        # 자동으로 제안 화면까지 도달하는지 + 질문 전송 후 총 시간
        for _ in range(60):
            if 'flow=proposal' in url(): break
            await pg.wait_for_timeout(250)
        total = time.time() - t0
        check('2e 제안 화면 자동 도달', 'flow=proposal' in url(), url()[-30:])
        check('2f 전송→제안 도달 8초 이내(이전 약 16초)', total < 8.0, f'{total:.1f}s')
        # ---- 제안 패널이 펼쳐질 때까지(연출 약 2.9초) 확인 전에는 판정에 반영되지 않는다
        await pg.wait_for_timeout(1000)
        e1 = [x for x in evs() if x['event'] == 'ut_app_event' and (x.get('props') or {}).get('name') == 'proposal_revealed']
        check('3a 패널 펼쳐지기 전엔 proposal_revealed 없음', len(e1) == 0, str(len(e1)))
        await pg.wait_for_timeout(2500)
        e2 = [x for x in evs() if x['event'] == 'ut_app_event' and (x.get('props') or {}).get('name') == 'proposal_revealed']
        check('3b 패널이 펼쳐지면 proposal_revealed 기록', len(e2) == 1, str(len(e2)))
        await pg.wait_for_timeout(3800)
        parts = [(x.get('task_id'), x['props'].get('part') or x['props']) for x in evs() if x['event'] in ('ut_task_part', 'ut_part_met', 'ut_task_part_met')]
        print('   parts events:', [str(x)[:100] for x in parts][-4:])
        await pg.screenshot(path='/tmp/iv_proposal.png')

        # ---- 4. 완료 후 재진입: 재생·자동 이동 반복 없음
        await pg.go_back(); await pg.wait_for_timeout(1500)   # 실제 뒤로가기 동작(브라우저 기록)
        check('4a 제안 화면에서 뒤로 → AI 개입(완성된 대화)', 'flow=intervention' in url(), url()[-30:])
        txt = await text()
        check('4b 완성된 대화 그대로(말풍선 2개·추천 주제)', '왜 저걸로 서비스 조사를 해왔지' in txt and '시장 변화 중심' in txt)
        check('4c 직접 이동 버튼 표시', '공동세션 제안 보기' in txt)
        await pg.wait_for_timeout(3500)
        check('4d 3.5초 뒤에도 자동 이동하지 않음(뒤로가기 갇힘 없음)', 'flow=intervention' in url(), url()[-30:])
        await pg.go_back(); await pg.wait_for_timeout(1500)
        check('4e 한 번 더 뒤로 → 프로젝트 화면', 'flow=project' in url(), url()[-30:])
        await A.get_by_role('button', name='이어서 하기').click(); await pg.wait_for_timeout(3500)
        check('4f 완료 후 재진입: 처음부터 재생하지 않고 자동 이동도 없음', 'flow=intervention' in url() and '공동세션 제안 보기' in await text() and '태훈님이 조사한 AI 서비스 사례를 요약했어요' not in await text(), url()[-30:])
        await A.get_by_role('button', name='공동세션 제안 보기').click(); await pg.wait_for_timeout(1500)
        check('4g 직접 이동 버튼 → 제안 화면', 'flow=proposal' in url(), url()[-30:])
        await pg.wait_for_timeout(4500)

        # ---- 5. 같은 세션에서 T04 를 끝까지 → T05
        names = ('세션 이어서 보기', '이 내용으로 확정', '초대 문안 확정', '메세지 보내기', '공동세션 입장하기', '세션 입장하기', '입장하기', '다음', '확인', '공동세션 하러가기')  # 위에 열린 시트의 버튼부터
        for i in range(24):
            if 'flow=session' in url() and 'session_room_opened' in json.dumps(evs()[-60:], ensure_ascii=False): break
            fr = FR(); bts = [x.split(' #')[0] for x in await visible_buttons(fr)]
            nxt = sorted([x for x in bts if x in names or '입장' in x], key=lambda x: names.index(x) if x in names else 6)
            print('   loop', i, url()[-28:], bts[:8], nxt[:2])
            if not nxt: await pg.wait_for_timeout(2500); continue
            await panel(pg, False)
            try: await A.get_by_role('button', name=nxt[0], exact=True).first.click(timeout=4000)
            except Exception as e: print('   click fail', str(e)[:120])
            await pg.wait_for_timeout(2500)
        check('5a 세션 방 진입 기록', 'session_room_opened' in json.dumps(evs()[-80:], ensure_ascii=False), url()[-30:])
        await claim(pg, '완료했어요'); await feedback(pg, 3, '')
        await pg.wait_for_timeout(2500)
        goals = [x.get('task_id') for x in evs() if x['event'] == 'ut_task_goal_reached']
        started = [x.get('task_id') for x in evs() if x['event'] == 'ut_task_started']
        check('5b T04 성공 판정(실제로 제안을 본 뒤)', 'T04' in goals, str(goals))
        check('5c 다음 태스크(T05) 시작', 'T05' in started, str(started))
        d = [x['props'] for x in evs() if x['event'] == 'ut_task_goal_reached' and x.get('task_id') == 'T04']
        print('   T04 goal detail:', json.dumps(d[-1], ensure_ascii=False)[:300] if d else None)
        print('\nFAILS:', FAILS or 'none')
        await b.close()
asyncio.run(main())
