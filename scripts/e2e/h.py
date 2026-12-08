import asyncio, sys, json, os
sys.path.insert(0,'/tmp/e2e')
from lib import *
def frame_by(pg, part):
    fs=[f for f in pg.frames if part in f.url]; return fs[0] if fs else None
async def panel(pg, open=True):
    t = pg.locator('.ut-toggle'); exp = await t.get_attribute('aria-expanded')
    if (exp=='true') != open: await t.click()
async def feedback(pg, diff, ans=''):
    await panel(pg, True)
    await pg.locator('.ut-scale button').nth(diff-1).click()
    if ans: await pg.locator('#ut-answer').fill(ans)
    await pg.get_by_role('button', name='다음 태스크').or_(pg.get_by_role('button', name='설문으로')).click()
    await pg.wait_for_timeout(1500)
async def claim(pg, name='완료했어요'):
    await panel(pg, True); await pg.get_by_role('button', name=name).click(); await pg.wait_for_timeout(800)
async def skip(pg): await claim(pg,'건너뛰기')
async def new_session(b, key='local-key'):
    ctx = await b.new_context(viewport={'width':402,'height':874}, is_mobile=True, has_touch=True, user_agent=UA)
    pg = await ctx.new_page()
    await pg.goto(f'http://localhost:4180/?k={key}&ut-reset=1'); await pg.wait_for_timeout(1500)
    await pg.get_by_text('동의하고 시작하기').click()
    await pg.get_by_role('button', name='시작하기').click(); await pg.wait_for_timeout(3000)
    await panel(pg, False)
    return ctx, pg
async def onboard(pg, deselect=None, chip=None):
    launch = frame_by(pg,'launch.html')
    if not await launch.evaluate('document.body.dataset.page'): await app(pg).locator('#open').click(); await pg.wait_for_timeout(4000)
    await frame_by(pg,'onboarding/index.html').locator('#skip-forward').click(); await pg.wait_for_timeout(1500)
    await app(pg).locator('#login-ut-guest').click(); await pg.wait_for_timeout(500)
    await app(pg).locator('#nickname').fill('테스트'); await app(pg).locator('#name-next').click(); await pg.wait_for_timeout(800)
    await app(pg).locator('#source-next').click(); await pg.wait_for_timeout(800)
    if deselect: await app(pg).locator(f'.project-choice[data-name="{deselect}"]').click()
    await app(pg).locator('#projects-next').click(); await pg.wait_for_timeout(3500)
    await app(pg).locator('#start').click(); await pg.wait_for_timeout(3500)
async def skip_to(pg, n):
    """T01..T(n-1) 를 건너뛰어 T(n) 시작 상태로."""
    for i in range(n-1):
        await skip(pg); await feedback(pg, 3, 'x' if i in (1,2,3,5,6,7) else '')
        await pg.wait_for_timeout(1500)
    await panel(pg, False)
async def btns(pg):
    fr = frame_by(pg,'mobile.html'); return [b.split(' #')[0] for b in await visible_buttons(fr)]
async def last_verdicts():
    import subprocess
    return subprocess.run(['npx','tsx','scripts/ut-verdicts.ts'],cwd='.',capture_output=True,text=True).stdout
