const { chromium } = require('playwright-core');
(async () => {
  const b = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox'] });
  const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
  await p.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle' });
  await p.waitForTimeout(500);
  await p.click('#start-btn');
  await p.waitForTimeout(800);
  const sample = async () => p.evaluate(() => new Promise((res) => {
    let n = 0; const t0 = performance.now();
    const tick = () => { n += 1; if (performance.now() - t0 < 2000) requestAnimationFrame(tick); else res(Math.round((n / (performance.now() - t0)) * 1000)); };
    requestAnimationFrame(tick);
  }));
  // 边跑边测，让相机和射线都在动
  await p.keyboard.down('w');
  const fps = await sample();
  await p.keyboard.up('w');
  console.log('FPS', fps);
  await b.close();
})();
