import asyncio, json, os
from playwright.async_api import async_playwright
UA='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
async def visible_buttons(frame):
    return await frame.evaluate("""()=>[...document.querySelectorAll('button,a,[role=button],[tabindex]')].filter(e=>{const r=e.getBoundingClientRect();const s=getComputedStyle(e);return r.width>0&&r.height>0&&s.visibility!=='hidden'&&s.display!=='none'}).map(e=>(e.getAttribute('aria-label')||e.innerText||e.id||e.tagName).replace(/\\s+/g,' ').trim().slice(0,40)+' #'+e.id)""")
def app(pg):
    return pg.frame_locator('iframe.app-frame')
def events():
    p='./.ut-data/events.json'
    return json.load(open(p)) if os.path.exists(p) else []
