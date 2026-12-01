const { chromium } = require('playwright-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-sandbox','--disable-gpu'] });
  const results = [];
  for (let i = 0; i < 6; i += 1) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
    const cards = await page.$$('[data-killer]');
    await cards[i].click();
    await page.click('#start-btn');
    await sleep(900);
    const name = await page.evaluate(() => window.__rt.sim.killer.name);
    // 站到房间中央，让夹子/闪现/飞斧都有落脚点
    await page.mouse.move(640, 400);
    await page.keyboard.press('f');
    await sleep(400);
    await page.keyboard.press('q');
    await sleep(600);
    await page.keyboard.down('f');
    await sleep(700);
    await page.keyboard.up('f');
    await sleep(300);
    const st = await page.evaluate(() => ({
      traps: window.__rt.sim.traps.length,
      axes: window.__rt.sim.hatchets.length,
      stalk: Math.round(window.__rt.sim.player.stalkMeter),
      powerCd: Math.round(window.__rt.sim.powerCooldown * 10) / 10,
      ultCd: Math.round(window.__rt.sim.ultCooldown * 10) / 10,
      toasts: window.__rt.sim.toast,
      status: window.__rt.sim.status,
    }));
    results.push({ killer: name, ...st, errors });
    await page.close();
  }
  console.log(JSON.stringify(results, null, 1));
  await browser.close();
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
