const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', (msg) => { if (msg.type() === 'error') errors.push('CONSOLE: ' + msg.text()); });
  page.on('pageerror', (err) => errors.push('PAGEERROR: ' + err.message));

  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(1000);
  await page.click('#start-btn');
  await page.waitForTimeout(1500);

  const info = await page.evaluate(() => {
    const rt = window.__rt;
    const sim = rt.sim;
    const w = sim.world;
    return {
      doors: w.doors.length,
      states: w.doors.reduce((m, d) => { m[d.state] = (m[d.state] || 0) + 1; return m; }, {}),
      circuits: w.circuits.map((c) => ({ name: c.name, rooms: c.rooms, broken: c.broken })),
      locked: w.doors.filter((d) => d.state === 'locked').map((d) => [d.a, d.b]),
      walls: w.walls.length,
      interact: sim.interactHint,
      feed: sim.feed.length,
    };
  });
  console.log(JSON.stringify(info, null, 2));
  await page.screenshot({ path: 'shots/new-01-play.png' });

  // 关灯看看纯黑暗中锥形视野的形状：朝北
  await page.mouse.move(720, 200);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/new-02-cone-north.png' });
  await page.mouse.move(1150, 450);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/new-03-cone-east.png' });

  console.log('ERRORS:', errors.slice(0, 12));
  await browser.close();
})();
