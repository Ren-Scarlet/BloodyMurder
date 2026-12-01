const { chromium } = require('playwright-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox','--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
  const cards = await page.$$('[data-killer]');
  await cards[3].click(); // 迈克尔·迈尔斯
  await page.click('#start-btn');
  await sleep(1200);
  // 走到幸存者附近，制造一次追逐
  await page.evaluate(() => {
    const st = window.__rt; const sim = st.sim;
    // 站到地图中间那间房，别让玩家一开局就贴在墙角
    const rooms = sim.world.rooms.filter(r => r.w > 220 && r.h > 200);
    const room = rooms[Math.floor(rooms.length / 2)] || sim.world.rooms[0];
    sim.player.x = room.cx - 60; sim.player.y = room.cy;
    const s = sim.survivors[0];
    s.x = room.cx + 130; s.y = room.cy - 40;
    s.angle = Math.atan2(sim.player.y - s.y, sim.player.x - s.x);
    s.state = 'flee';
    s.dialogue = '别过来！';
    s.dialogueTimer = 3;
    st.renderer.snapCamera(sim);
  });
  await sleep(1100);
  await page.mouse.move(900, 380);
  await page.keyboard.down('d');
  await sleep(600);
  await page.keyboard.up('d');
  await sleep(500);
  await page.screenshot({ path: 'shots/09-hero.png' });
  const st = await page.evaluate(() => ({
    states: window.__rt.sim.survivors.map(s => s.state),
    detected: window.__rt.sim.detected,
    alarm: Math.round(window.__rt.sim.alarm),
  }));
  console.log(JSON.stringify(st));
  await browser.close();
})();
