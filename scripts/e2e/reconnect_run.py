"""UT v3 중간 이탈·재접속 e2e: (a) 같은 탭 새로고침 (b) 탭을 닫고 새 탭으로 재접속 (c) 잘못된 경로(온보딩 화면)에 머문 경우의 복구.
앱 진행 상태(검토·공유·세션 기록)가 유지되고, 이어서 다음 태스크로 넘어갈 수 있으며, 복구는 정상 행동과 구분되게 기록되는지 본다.
사전 준비는 continuity_run.py 와 같다. 실행: python3 scripts/e2e/reconnect_run.py
"""
import sys, json, asyncio, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from h import *
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
def evs():
    p = os.path.join(ROOT, '.ut-data', 'events.json'); return json.load(open(p)) if os.path.exists(p) else []
def show(tag):
    for e in evs():
        if e['event'] in ('ut_resumed', 'ut_state_reset') and e['seq'] > show.last:
            print(f"  [{tag}] {e['event']} task={e.get('task_id')} {json.dumps({k: e['props'].get(k) for k in ('reason','forced','changes','navigated','gap_ms','phase','restored_state')}, ensure_ascii=False)}")
    show.last = max([e['seq'] for e in evs()] or [0])
show.last = 0
async def state(pg):
    fr = frame_by(pg, 'mobile.html')
    if not fr: return {'url': (frame_by(pg, 'onboarding') or frame_by(pg, 'launch')).url[-40:] if (frame_by(pg, 'onboarding') or frame_by(pg, 'launch')) else '(없음)'}
    return await fr.evaluate("()=>({url:location.pathname+location.search,review:Object.keys(localStorage).filter(k=>k.includes(':review:')).map(k=>{const v=JSON.parse(localStorage.getItem(k));return v.reviewed.filter(Boolean).length+'/'+v.reviewed.length+(v.completedAt?'C':'')}).join(','),journey:sessionStorage.getItem('plotto-journey')||''})")
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen', '--use-fake-device-for-media-stream', '--auto-accept-this-tab-capture'])
        ctx = await b.new_context(viewport={'width': 430, 'height': 900})
        pg = await ctx.new_page(); pg.on('dialog', lambda d: asyncio.ensure_future(d.dismiss()))
        await pg.goto('http://localhost:4180/?k=local-key&ut-reset=1'); await pg.wait_for_timeout(1500)
        await pg.get_by_text('동의하고 계속하기').click(); await pg.get_by_text('동의하지 않고 계속하기').click()
        await pg.get_by_text('동의하고 화면 공유 선택하기').click(); await pg.wait_for_timeout(2500)
        await pg.get_by_role('button', name='시작하기').click(); await pg.wait_for_timeout(3000)
        await panel(pg, False); await onboard(pg); await pg.wait_for_timeout(2500); await panel(pg, True)
        await pg.get_by_role('button', name='태스크 1 시작하기').click(); await pg.wait_for_timeout(3000)
        A = app(pg); await panel(pg, False)
        # T01 일부 진행(의견 1개 열기) 후 완료
        await A.get_by_text('브리핑 확인하기').click(); await pg.wait_for_timeout(2200)
        await A.get_by_text('수정 기획안 확인').first.click(); await pg.wait_for_timeout(2000)
        await A.get_by_text('수정 기획안 확인').first.click(); await pg.wait_for_timeout(2000)
        await A.get_by_text('수정 제안 3개 비교하기').click(); await pg.wait_for_timeout(2500)
        await A.locator('.revision-indicator').first.click(); await pg.wait_for_timeout(1500)
        await claim(pg, '완료했어요'); await feedback(pg, 3, '목표가 바뀌었어요 사례 선택 이유를 비교 결과로 활용해요'); await pg.wait_for_timeout(2000)
        print('T02 시작 직후', await state(pg)); show('T02 start')
        # (a) 같은 탭 새로고침(T02 수행 중)
        await pg.reload(); await pg.wait_for_timeout(5500)
        print('(a) 새로고침 후', await state(pg), '| 패널:', (await pg.locator('.ut-quest').inner_text())[:40].replace('\n', ' ')); show('a')
        # (b) 새 탭으로 재접속(sessionStorage 비어 있음, localStorage 유지)
        pg2 = await ctx.new_page(); pg2.on('dialog', lambda d: asyncio.ensure_future(d.dismiss()))
        await pg.close()
        await pg2.goto('http://localhost:4180/'); await pg2.wait_for_timeout(7500)
        print('(b) 새 탭 재접속 후', await state(pg2), '| 패널:', (await pg2.locator('.ut-quest').inner_text())[:40].replace('\n', ' ')); show('b')
        # (c) 잘못된 경로: 앱 화면을 온보딩으로 보내 4초 넘게 둔다
        await pg2.evaluate("document.querySelector('iframe.app-frame').contentWindow.location.replace('./onboarding/launch.html')")
        await pg2.wait_for_timeout(9000)
        print('(c) 온보딩에 머문 뒤', await state(pg2)); show('c')
        # 복구 뒤 T02 를 이어서 수행(저장 → 공유 → 완료)하고 T03 로 넘어간다
        A2 = app(pg2); await panel(pg2, False)
        for i in range(6):
            if await A2.get_by_text('수정 제안 3개 비교하기').count(): break
            if await A2.get_by_text('브리핑 확인하기').count(): await A2.get_by_text('브리핑 확인하기').click(); await pg2.wait_for_timeout(2000)
            await A2.get_by_text('수정 기획안 확인').first.click(); await pg2.wait_for_timeout(2000)
        await A2.get_by_text('수정 제안 3개 비교하기').click(); await pg2.wait_for_timeout(2500)
        await A2.locator('.revision-finish').click(); await pg2.wait_for_timeout(1200)
        if await A2.get_by_role('button', name='수정 끝내기').count(): await A2.get_by_role('button', name='수정 끝내기').click(); await pg2.wait_for_timeout(1500)
        await pg2.wait_for_timeout(4500)
        await A2.get_by_role('button', name='공유하기', exact=True).last.click(); await pg2.wait_for_timeout(3800)
        await claim(pg2, '완료했어요'); await feedback(pg2, 3, ''); await pg2.wait_for_timeout(2500)
        print('T03 시작 직후', await state(pg2)); show('T03 start')
        goals = [x.get('task_id') for x in evs() if x['event'] == 'ut_task_goal_reached']; print('GOALS', goals)
        await b.close()
asyncio.run(main())
