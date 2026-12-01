const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, deviceScaleFactor: 2 });
  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(500);
  await page.click('#start-btn');
  await page.waitForTimeout(800);

  const setup = async (which) => page.evaluate((w) => {
    const rt = window.__rt; const sim = rt.sim;
    const doors = sim.world.doors;
    const door = w === 'locked' ? doors.find((d) => d.state === 'locked') : doors.find((d) => d.state === 'closed' && (d.side === 'n' || d.side === 's'));
    const horizontal = door.side === 'n' || door.side === 's';
    const cx = door.x + door.w / 2;
    const cy = door.y + door.h / 2;
    sim.player.x = horizontal ? cx : cx - 40;
    sim.player.y = horizontal ? cy + 62 : cy;
    sim.player.angle = horizontal ? -Math.PI / 2 : 0;
    rt.renderer.snapCamera(sim);
    return { px: sim.player.x, py: sim.player.y, cam: { ...rt.renderer.camera }, side: door.side, state: door.state };
  }, which);

  for (const which of ['locked', 'closed']) {
    const s = await setup(which);
    await page.waitForTimeout(400);
    const cam = await page.evaluate(() => ({ ...window.__rt.renderer.camera }));
    await page.screenshot({
      path: `shots/zoom-${which}.png`,
      clip: { x: Math.max(0, s.px - cam.x - 150), y: Math.max(0, s.py - cam.y - 150), width: 300, height: 300 },
    });
    console.log(which, s.side, s.state);
  }
  await browser.close();
})();
