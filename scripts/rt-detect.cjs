const { chromium } = require('playwright-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox','--disable-gpu'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
  await page.click('#start-btn');
  await sleep(1000);
  const out = await page.evaluate(async () => {
    const st = window.__rt; const sim = st.sim;
    const s = sim.survivors[0];
    // 让幸存者正对玩家，距离 150
    sim.player.x = s.x - 150; sim.player.y = s.y;
    s.angle = Math.atan2(sim.player.y - s.y, sim.player.x - s.x);
    s.stunTimer = 0;
    await new Promise(r => setTimeout(r, 500));
    return {
      dist: Math.round(Math.hypot(sim.player.x - s.x, sim.player.y - s.y)),
      facing: Math.round(s.angle * 100) / 100,
      state: s.state,
      alert: Math.round(s.alert),
      detected: sim.detected,
      alarm: Math.round(sim.alarm),
      playerCrouch: sim.player.crouching,
      stealth: sim.player.stealth,
    };
  });
  console.log(JSON.stringify(out, null, 1));
  await browser.close();
})();
