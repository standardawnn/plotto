"""모든 화면 뒤로가기 회귀 검사: 인앱 뒤로가기·브라우저 뒤로가기가 '직전에 본 화면'으로 가고, 서로 되돌아오는 루프가 없는지 본다.
경로: 홈 → 프로젝트 → AI 개입 → 제안 → 예약(3단계) / 프로젝트 → 의견 확인 → 의견 전달. 일반(비 UT) 빌드를 정적 서버로 연다.
  npx vite build && (cd dist && python3 -m http.server 4190 &) && python3 scripts/e2e/back_nav_run.py
"""
from playwright.sync_api import sync_playwright
import sys
B='http://localhost:4190'
def start(p):
    b=p.chromium.launch(executable_path='/usr/bin/google-chrome',args=['--no-sandbox'])
    pg=b.new_context(viewport={'width':430,'height':900}).new_page()
    pg.goto(B+'/'); pg.wait_for_timeout(500)
    pg.evaluate("localStorage.setItem('plotto-nickname','a');localStorage.setItem('plotto-projects','[\"마케팅 프로젝트\",\"청년 도움 프로젝트\"]')")
    pg.goto(B+'/'); pg.wait_for_timeout(2500)
    return b,pg
def fr(pg): return next((f for f in pg.frames if 'mobile.html' in f.url),None)
def where(pg):
    f=fr(pg)
    if not f: return 'NOFRAME '+str([x.url for x in pg.frames])
    u=f.url.split('mobile.html')[-1]
    try: t=f.evaluate("document.body.innerText.replace(/\\s+/g,' ').slice(0,60)")
    except Exception: t='?'
    return u+' | '+t
def btns(pg):
    f=fr(pg); return f.evaluate("[...document.querySelectorAll('button,[role=button]')].filter(b=>b.offsetParent).map(b=>(b.getAttribute('aria-label')||b.innerText||'').trim().replace(/\\s+/g,' ').slice(0,18))")
def click(pg,name,exact=True):
    fr(pg).get_by_role('button',name=name,exact=exact).first.click(timeout=4000); pg.wait_for_timeout(1500)
def back(pg):
    pg.evaluate('history.back()'); pg.wait_for_timeout(2200)

def fl(pg):
    f=fr(pg)
    if not f: return None
    return f.url.split('flow=')[-1].split('&')[0].split('#')[0]+('#s' if '#session' in f.url else '')
def step(pg):
    t=where(pg)
    return 'topic' if '주제를 알려' in t else 'time' if '시간을 정해' in t else 'msg' if '메세지를 남길' in t else '?'
R=[]
def chk(n,ok,i=''): print(('PASS ' if ok else 'FAIL ')+n+' '+str(i)); R.append(ok)
def to_booking(pg):
    click(pg,'프로젝트'); click(pg,'이어서 하기')
    fr(pg).evaluate("document.querySelector('textarea').focus()"); pg.wait_for_timeout(400)
    fr(pg).evaluate("[...document.querySelectorAll('.keyboard button')].find(b=>b.textContent.trim()==='보내기').click()")
    for _ in range(60):
        if fl(pg)=='proposal': break
        pg.wait_for_timeout(250)
    pg.wait_for_timeout(4500); click(pg,'공동세션 하러가기'); pg.wait_for_timeout(800); click(pg,'이 내용으로 확정'); pg.wait_for_timeout(2000)
def nav(pg,screen): fr(pg).evaluate(f"parent.postMessage({{type:'plotto:navigate',screen:{screen}}},location.origin)"); pg.wait_for_timeout(2500)

with sync_playwright() as p:
    b,pg=start(p)
    chk('home',fl(pg)=='briefing')
    click(pg,'프로젝트'); click(pg,'이어서 하기'); chk('AI 개입',fl(pg)=='intervention')
    click(pg,'뒤로 가기'); chk('인앱 뒤로가기 → 프로젝트',fl(pg)=='project')
    back(pg); chk('브라우저 뒤로가기 → 홈(루프 없음)',fl(pg)=='briefing')
    to_booking(pg); chk('예약 1단계',step(pg)=='topic')
    click(pg,'다음'); click(pg,'다음'); pg.wait_for_timeout(1200); chk('예약 3단계',step(pg)=='msg')
    back(pg); chk('브라우저 뒤로가기 3→2단계',step(pg)=='time')
    back(pg); chk('브라우저 뒤로가기 2→1단계',step(pg)=='topic')
    click(pg,'이전 화면'); chk('예약 1단계 인앱 뒤로가기 → 제안',fl(pg)=='proposal'); pg.wait_for_timeout(4500)
    back(pg); chk('제안 → AI 개입',fl(pg)=='intervention')
    back(pg); chk('AI 개입 → 프로젝트',fl(pg)=='project')
    back(pg); chk('프로젝트 → 홈',fl(pg)=='briefing')
    click(pg,'프로젝트'); nav(pg,2); chk('의견 확인',fl(pg)=='feedback')
    fr(pg).locator('button.back-button').first.click(); pg.wait_for_timeout(2000); chk('의견 확인 인앱 뒤로가기 → 프로젝트',fl(pg)=='project')
    back(pg); chk('브라우저 뒤로가기 → 홈(루프 없음)',fl(pg)=='briefing')
    click(pg,'프로젝트'); nav(pg,2); nav(pg,3); chk('의견 전달',fl(pg)=='classification')
    fr(pg).locator('button.flow-back').first.click(); pg.wait_for_timeout(2000); chk('의견 전달 인앱 뒤로가기 → 의견 확인',fl(pg)=='feedback')
    back(pg); chk('브라우저 뒤로가기 → 프로젝트',fl(pg)=='project')
    b.close()
print('ALL PASS' if all(R) else 'FAILED'); sys.exit(0 if all(R) else 1)
