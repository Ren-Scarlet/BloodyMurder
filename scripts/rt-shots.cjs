const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errs.push(m.text()); });
  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(500);
  await page.click('#start-btn');
  await page.waitForTimeout(900);

  // 1. 整体：站在大厅中间朝北
  await page.evaluate(() => {
    const rt = window.__rt; const sim = rt.sim;
    const room = sim.world.rooms.find((r) => r.id === 'hall') ?? sim.world.rooms[0];
    sim.player.x = room.cx; sim.player.y = room.cy; sim.player.angle = -Math.PI / 2;
    rt.renderer.snapCamera(sim);
  });
  await page.mouse.move(720, 120);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'shots/fin-01-hall.png' });

  // 2. 锁着的门
  const locked = await page.evaluate(() => {
    const rt = window.__rt; const sim = rt.sim;
    const door = sim.world.doors.find((d) => d.state === 'locked');
    if (!door) return null;
    const vertical = door.side === 'e' || door.side === 'w';
    sim.player.x = vertical ? door.x + door.w / 2 - 46 : door.x + door.w / 2;
    sim.player.y = vertical ? door.y + door.h / 2 : door.y + door.h / 2 + 46;
    sim.player.angle = vertical ? 0 : -Math.PI / 2;
    rt.renderer.snapCamera(sim);
    return { id: door.id, a: door.a, b: door.b };
  });
  console.log('LOCKED', locked);
  await page.waitForTimeout(400);
  await page.mouse.move(900, 450);
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/fin-02-locked.png' });

  // 3. 砸电闸
  await page.evaluate(() => {
    const rt = window.__rt; const sim = rt.sim;
    const c = sim.world.circuits[0];
    sim.player.x = c.breaker.x + 13;
    sim.player.y = c.breaker.y + c.breaker.h + 44;
    sim.player.angle = -Math.PI / 2;
    rt.renderer.snapCamera(sim);
  });
  await page.waitForTimeout(300);
  await page.keyboard.press('e');
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'shots/fin-03-breaker.png' });

  // 4. 抓到人 / 处决提示
  await page.evaluate(() => {
    const rt = window.__rt; const sim = rt.sim;
    const s = sim.survivors[0];
    const p = sim.player;
    s.x = p.x + 40; s.y = p.y + 10;
    s.health = 'downed'; s.state = 'downed'; s.bleedout = 24; s.hp = 0;
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'shots/fin-04-execute.png' });
  console.log('HINT', await page.evaluate(() => window.__rt.sim.interactHint));

  // 5. 大厅
  await page.evaluate(() => { window.__rt.paused = true; });
  await page.evaluate(() => {
    document.getElementById('hud').hidden = true;
    document.getElementById('menu').hidden = false;
  });
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/fin-05-menu.png' });

  console.log('ERRORS', errs.slice(0, 8));
  await browser.close();
})();
