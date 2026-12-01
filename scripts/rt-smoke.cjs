const { chromium } = require('playwright-core');
const fs = require('fs');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push('CONSOLE: ' + msg.text());
  });
  page.on('pageerror', (err) => errors.push('PAGEERROR: ' + err.message));

  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'shots/01-menu.png' });

  // 选一个杀手 + 进入猎场
  const killerCards = await page.$$('[data-killer]');
  if (killerCards.length > 1) await killerCards[1].click();
  await page.waitForTimeout(200);
  await page.click('#start-btn');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'shots/02-game.png' });

  // 走两步
  await page.mouse.move(900, 400);
  await page.keyboard.down('d');
  await page.waitForTimeout(700);
  await page.keyboard.up('d');
  await page.keyboard.down('w');
  await page.waitForTimeout(500);
  await page.keyboard.up('w');
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/03-move.png' });

  const info = await page.evaluate(() => {
    const canvas = document.getElementById('rt-canvas');
    return {
      hasCanvas: Boolean(canvas),
      canvasSize: canvas ? [canvas.width, canvas.height] : null,
      hud: !document.getElementById('hud').hidden,
      contract: document.getElementById('hud-contract').textContent,
      killer: document.getElementById('hud-killer').textContent,
      progress: document.getElementById('hud-progress').textContent,
      stance: document.getElementById('hud-stance').textContent,
    };
  });
  fs.writeFileSync('shots/info.json', JSON.stringify({ info, errors }, null, 2));
  console.log(JSON.stringify({ info, errors }, null, 2));
  await browser.close();
})().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
