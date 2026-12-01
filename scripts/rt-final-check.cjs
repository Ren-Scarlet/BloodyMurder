/**
 * 综合验收：HUD 真数据 / 音效触发 / 门与锁 / 幸存者放板反制。
 * 依赖 5180 端口的开发服务器。
 */
const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));

  // 拦截所有音频播放，统计中文素材名
  await page.addInitScript(() => {
    window.__plays = [];
    const orig = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      try {
        const u = decodeURIComponent(this.src || '');
        window.__plays.push(u.includes('/assets/audio/') ? u.split('/assets/audio/')[1] : u);
      } catch (e) { /* ignore */ }
      return orig.apply(this, arguments).catch(() => {});
    };
  });

  await page.goto('http://127.0.0.1:5180/', { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(400);
  await page.click('#start-btn');
  await page.waitForTimeout(700);

  const initial = await page.evaluate(() => {
    const sim = window.__rt.sim;
    const pallets = sim.world.props.filter((p) => p.kind === 'pallet');
    return {
      killers: sim.killer.name,
      rooms: sim.world.rooms.length,
      doors: sim.world.doors.length,
      locked: sim.world.doors.filter((d) => d.state === 'locked').length,
      circuits: sim.world.circuits.length,
      pallets: pallets.length,
      palletsDown: pallets.filter((p) => p.down).length,
      clock: document.getElementById('hud-clock').textContent,
    };
  });

  // 走一段路：脚步音效 + 时钟走动
  await page.keyboard.down('w');
  await page.waitForTimeout(2200);
  await page.keyboard.up('w');
  const clockAfter = await page.evaluate(() => ({
    clock: document.getElementById('hud-clock').textContent,
    simTime: Math.round(window.__rt.sim.time * 100) / 100,
  }));

  // 挥刀 + 力量 + 大招 + 卡牌：看冷却条和音效
  await page.mouse.click(760, 400);
  await page.waitForTimeout(200);
  await page.keyboard.press('f');
  await page.waitForTimeout(250);
  const powerCd = await page.evaluate(() => ({
    height: document.getElementById('hud-power-cd').style.height,
    max: window.__rt.sim.powerCooldownMax,
    cur: window.__rt.sim.powerCooldown,
  }));
  await page.keyboard.press('1');
  await page.waitForTimeout(300);
  const cardFeed = await page.evaluate(() => window.__rt.sim.feed.map((f) => f.text));

  // 幸存者放板：把人放在板南侧、杀手放在板北侧，逼他逃跑时拽板
  const board = await page.evaluate(async () => {
    const sim = window.__rt.sim;
    const prop = sim.world.props.find((p) => p.kind === 'pallet' && !p.broken && !p.down);
    if (!prop) return { error: 'no pallet' };
    const cx = prop.x + prop.w / 2;
    const cy = prop.y + prop.h / 2;
    const s = sim.survivors[0];
    s.health = 'healthy'; s.hp = 4; s.hidden = false; s.armed = false;
    s.stunTimer = 0; s.bleedout = 0; s.fear = 90;
    s.x = cx; s.y = cy + 40;
    s.state = 'flee'; s.stateTimer = 8; s.path = []; s.repathTimer = 0;
    s.lastSeen = { x: sim.player.x, y: sim.player.y }; s.lastSeenAge = 0;
    sim.player.x = cx; sim.player.y = cy - 40;
    sim.player.undetectable = false; sim.player.stealth = false;
    sim.alarm = 0; sim.exitOpen = false;
    await new Promise((res) => setTimeout(res, 1400));
    return {
      down: prop.down,
      broken: prop.broken,
      stunned: Math.round(sim.player.stunned * 10) / 10,
      navDirty: sim.navDirty,
      feed: sim.feed.map((f) => f.text),
      hint: sim.interactHint,
    };
  });

  // 砸板：等击晕过去，把杀手挪到板边按 E
  const smash = await page.evaluate(async () => {
    const sim = window.__rt.sim;
    const prop = sim.world.props.find((p) => p.kind === 'pallet' && p.down && !p.broken);
    if (!prop) return { error: 'no down pallet' };
    sim.player.stunned = 0;
    sim.player.x = prop.x + prop.w / 2;
    sim.player.y = prop.y + prop.h / 2 + 30;
    await new Promise((res) => setTimeout(res, 120));
    return { hintBefore: sim.interactHint };
  });
  await page.keyboard.press('e');
  await page.waitForTimeout(300);
  const afterSmash = await page.evaluate(() => {
    const sim = window.__rt.sim;
    const prop = sim.world.props.find((p) => p.kind === 'pallet' && p.down);
    return { broken: prop ? prop.broken : null, feed: sim.feed.map((f) => f.text) };
  });

  const plays = await page.evaluate(() => window.__plays);
  const counts = {};
  for (const n of plays) counts[n] = (counts[n] || 0) + 1;

  await page.screenshot({ path: 'shots/final-01-play.png' });
  console.log(JSON.stringify({
    initial, clockAfter, powerCd, cardFeed: cardFeed.slice(0, 3),
    board, smash, afterSmash,
    audio: counts, audioTotal: plays.length, errors,
  }, null, 2));

  await browser.close();
})();
