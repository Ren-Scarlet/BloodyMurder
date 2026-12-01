const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(600);
  await page.click('#start-btn');
  await page.waitForTimeout(900);

  // 把门打开一半，站在门正前方看过去
  const info = await page.evaluate(() => {
    const rt = window.__rt;
    const sim = rt.sim;
    const doors = sim.world.doors;
    const door = doors.find((d) => d.state === 'closed') ?? doors[0];
    const horizontal = door.side === 'n' || door.side === 's';
    // 站在门的一侧、正对门洞
    const cx = door.x + door.w / 2;
    const cy = door.y + door.h / 2;
    sim.player.x = horizontal ? cx : cx - 110;
    sim.player.y = horizontal ? cy - 110 : cy;
    sim.player.angle = horizontal ? Math.PI / 2 : 0;
    rt.renderer.snapCamera(sim);
    return { state: door.state, side: door.side, px: sim.player.x, py: sim.player.y, cam: { ...rt.renderer.camera } };
  });
  console.log('SETUP', info);
  await page.waitForTimeout(300);
  const screen = { x: info.px - info.cam.x, y: info.py - info.cam.y };
  console.log('PLAYER SCREEN', screen);
  await page.screenshot({ path: 'shots/new-07-door-front.png' });
  await page.screenshot({
    path: 'shots/new-08-door-zoom.png',
    clip: { x: Math.max(0, screen.x - 260), y: Math.max(0, screen.y - 260), width: 520, height: 520 },
  });

  // 打开这扇门再拍一张
  await page.keyboard.press('e');
  await page.waitForTimeout(500);
  await page.screenshot({
    path: 'shots/new-09-door-open.png',
    clip: { x: Math.max(0, screen.x - 260), y: Math.max(0, screen.y - 260), width: 520, height: 520 },
  });
  console.log('DOOR STATE', await page.evaluate(() => window.__rt.sim.world.doors.map((d) => d.state).join(',')));
  await browser.close();
})();
