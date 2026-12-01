const { chromium } = require('playwright-core');
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.addInitScript(() => {
    window.__plays = [];
    const orig = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      try { window.__plays.push({ src: decodeURIComponent(this.src.split('/assets/audio/')[1] || this.src), t: Math.round(performance.now()) }); } catch (e) {}
      return orig.apply(this, arguments).catch(() => {});
    };
  });
  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(400);
  await page.click('#start-btn');
  await page.waitForTimeout(600);
  // 走两步（脚步）、挥刀、放夹子
  await page.keyboard.down('w'); await page.waitForTimeout(900); await page.keyboard.up('w');
  await page.mouse.click(800, 400);
  await page.waitForTimeout(300);
  await page.keyboard.press('f');
  await page.waitForTimeout(500);
  // 让一个幸存者贴着杀手，触发心跳
  await page.evaluate(() => {
    const sim = window.__rt.sim; const s = sim.survivors[0];
    s.x = sim.player.x + 120; s.y = sim.player.y + 40; s.health = 'healthy';
  });
  await page.waitForTimeout(1600);
  const plays = await page.evaluate(() => window.__plays);
  const counts = {};
  for (const p of plays) counts[p.src] = (counts[p.src] || 0) + 1;
  console.log(counts);
  console.log('total', plays.length);
  await browser.close();
})();
