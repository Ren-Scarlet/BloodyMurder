const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errs.push('CONSOLE ' + m.text()); });

  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(500);
  await page.click('#start-btn');
  await page.waitForTimeout(600);

  // 记录幸存者初始位置
  await page.evaluate(() => {
    window.__start = window.__rt.sim.survivors.map((s) => ({ id: s.id, x: s.x, y: s.y }));
  });

  // 用键盘乱跑 + 挥刀，模拟 25 秒真实游玩
  const keys = ['w', 'a', 's', 'd'];
  for (let i = 0; i < 50; i += 1) {
    const k = keys[i % 4];
    await page.keyboard.down(k);
    await page.keyboard.down('Shift');
    if (i % 3 === 0) await page.mouse.click(800, 400);
    await page.waitForTimeout(320);
    await page.keyboard.up(k);
    await page.keyboard.up('Shift');
    if (i % 7 === 0) await page.keyboard.press('e');
  }

  const stats = await page.evaluate(() => {
    const sim = window.__rt.sim;
    const moved = sim.survivors.filter((s) => {
      const a = window.__start.find((x) => x.id === s.id);
      return a && Math.hypot(s.x - a.x, s.y - a.y) > 30;
    }).length;
    return {
      time: Math.round(sim.time),
      movedSurvivors: moved,
      doors: sim.world.doors.reduce((m, d) => { m[d.state] = (m[d.state] || 0) + 1; return m; }, {}),
      kills: sim.kills,
      bp: sim.bloodPoints,
      feed: sim.feed.map((f) => f.text),
      status: sim.status,
      playerRoom: sim.player.room.name,
      stuck: sim.survivors.filter((s) => s.health !== 'dead' && s.state !== 'downed').map((s) => s.state),
    };
  });
  console.log(JSON.stringify(stats, null, 2));

  const fps = await page.evaluate(() => new Promise((res) => {
    let n = 0; const t0 = performance.now();
    const tick = () => { n += 1; if (performance.now() - t0 < 2000) requestAnimationFrame(tick); else res(Math.round((n / (performance.now() - t0)) * 1000)); };
    requestAnimationFrame(tick);
  }));
  console.log('FPS', fps);
  await page.screenshot({ path: 'shots/fin-06-after-play.png' });
  console.log('ERRORS', errs.slice(0, 8));
  await browser.close();
})();
