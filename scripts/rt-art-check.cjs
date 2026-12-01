const { chromium } = require('playwright-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox','--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('response', r => { if (r.status() >= 400) errs.push(r.status() + ' ' + r.url()); });
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
  await page.screenshot({ path: 'shots/10-menu.png' });

  const cards = await page.$$('[data-killer]');
  await cards[0].click();
  await page.click('#start-btn');
  await sleep(1400);

  // 把玩家放到地图中部某间房里，并把两名幸存者挪到旁边
  await page.evaluate(() => {
    const st = window.__rt; const sim = st.sim;
    const rooms = sim.world.rooms.filter(r => r.w > 200 && r.h > 200);
    const room = rooms[Math.floor(rooms.length / 2)] || sim.world.rooms[0];
    sim.player.x = room.cx; sim.player.y = room.cy;
    sim.survivors.slice(0, 2).forEach((s, i) => {
      s.x = room.cx + (i === 0 ? 130 : -120);
      s.y = room.cy + (i === 0 ? -60 : 70);
      s.angle = Math.atan2(sim.player.y - s.y, sim.player.x - s.x);
      s.state = i === 0 ? 'flee' : 'patrol';
    });
    st.renderer.snapCamera(sim);
  });
  await sleep(1200);
  await page.screenshot({ path: 'shots/11-art.png' });

  const info = await page.evaluate(() => ({
    portraits: window.__rt.sim.survivors.slice(0, 2).map(s => s.portrait),
    killer: window.__rt.sim.killer.portrait,
    lit: window.__rt.sim.survivors.slice(0, 2).map(s => s.state),
  }));
  console.log(JSON.stringify({ info, errs: errs.slice(0, 5) }, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
