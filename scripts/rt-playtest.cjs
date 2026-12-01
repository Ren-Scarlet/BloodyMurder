const { chromium } = require('playwright-core');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
  await page.click('#start-btn');
  await sleep(1000);

  const before = await page.evaluate(() =>
    window.__rt.sim.survivors.map((s) => [Math.round(s.x), Math.round(s.y)]),
  );
  await sleep(4000);
  const after = await page.evaluate(() =>
    window.__rt.sim.survivors.map((s) => [Math.round(s.x), Math.round(s.y), s.state]),
  );
  const moved = after.filter((a, i) => Math.abs(a[0] - before[i][0]) + Math.abs(a[1] - before[i][1]) > 8).length;

  // 钉住目标，避免它边打边跑
  const target = await page.evaluate(() => {
    const st = window.__rt;
    const sim = st.sim;
    const s = sim.survivors.find((x) => x.health === 'healthy');
    s.stunTimer = 60;
    s.state = 'idle';
    sim.player.x = s.x - 42;
    sim.player.y = s.y;
    return { id: s.id, name: s.name, hp: s.hp };
  });
  await sleep(1000);

  const aim = await page.evaluate((id) => {
    const st = window.__rt;
    const s = st.sim.survivors.find((x) => x.id === id);
    return { x: s.x - st.renderer.camera.x, y: s.y - st.renderer.camera.y };
  }, target.id);
  await page.mouse.move(aim.x, aim.y);
  await sleep(120);

  const readTarget = () =>
    page.evaluate((id) => {
      const sim = window.__rt.sim;
      const s = sim.survivors.find((x) => x.id === id);
      return { hp: s.hp, health: s.health, kills: sim.kills, bp: Math.round(sim.bloodPoints) };
    }, target.id);

  await page.mouse.down();
  await page.mouse.up();
  await sleep(750);
  const hit1 = await readTarget();

  await page.evaluate((id) => {
    const s = window.__rt.sim.survivors.find((x) => x.id === id);
    s.stunTimer = 60;
  }, target.id);
  await page.mouse.down();
  await page.mouse.up();
  await sleep(900);
  const hit2 = await readTarget();

  // 处决
  await page.evaluate((id) => {
    const sim = window.__rt.sim;
    const s = sim.survivors.find((x) => x.id === id);
    sim.player.x = s.x + 36;
    sim.player.y = s.y;
    s.stunTimer = 60;
  }, target.id);
  await sleep(100);
  await page.keyboard.press('e');
  await sleep(600);
  await page.screenshot({ path: 'shots/04-execute.png' });
  await sleep(2400);
  const done = await page.evaluate(() => ({
    kills: window.__rt.sim.kills,
    executions: window.__rt.sim.executions,
    bp: Math.round(window.__rt.sim.bloodPoints),
    progress: window.__rt.sim.contract.progress,
    target: window.__rt.sim.contract.target,
    label: window.__rt.sim.contract.label,
    exitOpen: window.__rt.sim.exitOpen,
    status: window.__rt.sim.status,
  }));
  await page.screenshot({ path: 'shots/05-after.png' });

  // 卡牌冷却是否生效
  await page.keyboard.press('1');
  await sleep(250);
  const card = await page.evaluate(() => ({
    cd: window.__rt.sim.cardCooldowns.map((v) => Math.round(v * 10) / 10),
    toast: window.__rt.sim.toast,
  }));

  console.log(JSON.stringify({ moved, states: after.map((a) => a[2]), target, hit1, hit2, done, card, errors }, null, 1));
  await browser.close();
})().catch((e) => {
  console.error('FATAL', e.message);
  process.exit(1);
});
