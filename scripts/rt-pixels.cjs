const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(500);
  await page.click('#start-btn');
  await page.waitForTimeout(900);

  const res = await page.evaluate(() => {
    const rt = window.__rt; const sim = rt.sim;
    const room = sim.world.rooms.find((r) => r.id === 'hall') ?? sim.world.rooms[0];
    sim.player.x = room.cx; sim.player.y = room.cy; sim.player.angle = -Math.PI / 2;
    rt.renderer.snapCamera(sim);
    rt.renderer.draw(sim);
    const cam = rt.renderer.camera;
    const c = document.getElementById('rt-canvas');
    const g = c.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const pick = (wx, wy) => {
      const sx = Math.round((wx - cam.x) * dpr), sy = Math.round((wy - cam.y) * dpr);
      const d = g.getImageData(sx, sy, 1, 1).data;
      return [d[0], d[1], d[2]];
    };
    const px = sim.player.x, py = sim.player.y;
    return {
      atFeet: pick(px, py + 30),
      cone40: pick(px + 12, py - 40),
      cone60: pick(px + 20, py - 60),
      cone120: pick(px + 30, py - 120),
      cone200: pick(px + 30, py - 200),
      cone220: pick(px + 60, py - 220),
      behind: pick(px, py + 90),
      sideRoom: pick(px + 300, py + 120),
      farRoom: pick(px - 380, py - 220),
      outside: pick(px + 500, py + 300),
      len: Math.round(Math.max(...rt.renderer.cone.map((p) => Math.hypot(p.x - px, p.y - py)))),
      roomW: Math.round(room.w), roomH: Math.round(room.h),
    };
  });
  console.log(res);
  await browser.close();
})();
