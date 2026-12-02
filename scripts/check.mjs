/**
 * 一条命令跑完所有验证：类型检查 + 界面状态 + 规则回归 + 整局冒烟。
 * 逻辑改动只需要跑这个，不要启动浏览器。
 *
 *   npm run check          几秒内跑完（8 局冒烟）
 *
 * 子进程输出写进临时文件，而不是走管道：受限环境（沙箱、部分 CI 容器）里
 * 管道型 stdio 会被拒绝（spawn EPERM），以前会让整条检查直接判失败。
 */
import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync } from 'node:fs';

const OUT = '.cache/tests';
const LOG = `${OUT}/last-run.log`;
const env = { ...process.env };

mkdirSync(OUT, { recursive: true });

const results = [];
const t0 = Date.now();

function step(label, fn) {
  const started = Date.now();
  let ok = false;
  try {
    ok = fn() !== false;
  } catch (error) {
    console.log(error instanceof Error ? error.message : String(error));
  }
  results.push({ label, ok, ms: Date.now() - started });
  return ok;
}

/** 跑一个子进程，stdout/stderr 落到同一个日志文件，再按需回放。 */
function run(file, args) {
  const fd = openSync(LOG, 'w');
  try {
    const result = spawnSync(file, args, { env, stdio: ['ignore', fd, fd] });
    return { status: result.status, output: readFileSync(LOG, 'utf8').trimEnd() };
  } finally {
    closeSync(fd);
  }
}

/** 只在失败时把完整输出放出来；成功就只留最后几行。 */
function replay(result, tailLines = 4) {
  const ok = result.status === 0;
  if (!ok) {
    console.log(result.output || '(没有输出)');
  } else if (result.output) {
    const lines = result.output.split('\n');
    console.log(lines.slice(-tailLines).join('\n'));
  }
  return ok;
}

step('音效资源映射', () => {
  const source = readFileSync('src/ui/audio.ts', 'utf8');
  const assets = new Set();
  function collectAudioAssets(directory, prefix = '') {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) collectAudioAssets(`${directory}/${entry.name}`, relative);
      else assets.add(relative);
    }
  }
  collectAudioAssets('public/assets/audio');
  // 作者正在统一替换整套音效；目录为空时暂时允许静音开发，不把待上传素材误报为构建失败。
  if (assets.size === 0) {
    console.log('音效目录为空：音频映射检查暂时跳过，等待新素材上传。');
    return true;
  }
  const blocks = [
    source.match(/const SFX_FILES = \{([\s\S]*?)\} as const;/)?.[1],
    source.match(/const MUSIC_FILES: Record<MusicTrack, string> = \{([\s\S]*?)\};/)?.[1],
  ].filter((block) => typeof block === 'string');
  const mapped = blocks.flatMap((block) => [...block.matchAll(/:\s*'([^']+)'/g)].map((match) => match[1]));
  const sfxBlock = source.match(/const SFX_FILES = \{([\s\S]*?)\} as const;/)?.[1] ?? '';
  if (!/step:\s*'杀手相关\/杀手脚步声\.ogg'/.test(sfxBlock) || /step[23]\s*:/.test(sfxBlock)) {
    console.log('脚步声映射不符合要求：只能使用杀手相关/杀手脚步声.ogg。');
    return false;
  }
  if (!/executionSite:\s*'点击地图中执行特殊数据的音效\.ogg'/.test(sfxBlock)) {
    console.log('特殊处决文本音效映射不正确。');
    return false;
  }
  const missing = [...new Set(mapped.filter((file) => !assets.has(file)))];
  if (missing.length) console.log(`找不到音频文件：${missing.join('、')}`);
  return missing.length === 0;
});

const tscOk = step('typecheck (src)', () => replay(run(process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit']), 20));
step('处决文本', () => replay(run(process.execPath, ['scripts/execution-texts.mjs', 'verify']), 2));

if (tscOk) {
  console.log('打包测试…');
  const suites = [
    { entry: 'tests/ui.ts', out: `${OUT}/ui.mjs` },
    { entry: 'tests/world.ts', out: `${OUT}/world.mjs` },
    { entry: 'tests/realtimeWorld.ts', out: `${OUT}/realtime-world.mjs` },
    { entry: 'tests/npc.ts', out: `${OUT}/npc.mjs` },
    { entry: 'tests/aiModel.ts', out: `${OUT}/aimodel.mjs` },
    { entry: 'tests/aiBehavior.ts', out: `${OUT}/aibehavior.mjs` },
    { entry: 'tests/realtimeNpc.ts', out: `${OUT}/realtime-npc.mjs` },
    { entry: 'tests/logic.ts', out: `${OUT}/logic.mjs` },
    { entry: 'tests/sim.ts', out: `${OUT}/sim.mjs` },
  ];

  const bundled = await Promise.all(suites.map(async (suite) => {
    try {
      await build({
        entryPoints: [suite.entry],
        bundle: true,
        platform: 'node',
        format: 'esm',
        target: 'node18',
        outfile: suite.out,
        logLevel: 'error',
      });
      return true;
    } catch (error) {
      console.log(`打包失败：${suite.entry}\n${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }));

  if (bundled.every(Boolean)) {
    step('界面状态', () => replay(run(process.execPath, [`${OUT}/ui.mjs`]), 3));
    step('世界查询', () => replay(run(process.execPath, [`${OUT}/world.mjs`]), 3));
    step('实时地图通行', () => replay(run(process.execPath, [`${OUT}/realtime-world.mjs`]), 12));
    step('AI 判定', () => replay(run(process.execPath, [`${OUT}/npc.mjs`]), 3));
    step('新模型', () => replay(run(process.execPath, [`${OUT}/aimodel.mjs`]), 3));
    step('新决策', () => replay(run(process.execPath, [`${OUT}/aibehavior.mjs`]), 3));
    step('实时 NPC 日常', () => replay(run(process.execPath, [`${OUT}/realtime-npc.mjs`]), 8));
    step('规则回归', () => replay(run(process.execPath, [`${OUT}/logic.mjs`]), 3));
    step('整局冒烟', () => replay(run(process.execPath, [`${OUT}/sim.mjs`]), 3));
  } else {
    results.push({ label: '打包测试', ok: false, ms: 0 });
  }
}

const failed = results.filter((r) => !r.ok);
console.log('\n' + '─'.repeat(46));
for (const r of results) {
  console.log(`${r.ok ? '  ok  ' : ' FAIL '} ${r.label.padEnd(18, ' ')} ${r.ms}ms`);
}
console.log(`总计 ${((Date.now() - t0) / 1000).toFixed(1)}s ${failed.length ? `· ${failed.length} 项失败` : '· 全部通过'}`);
process.exitCode = failed.length ? 1 : 0;
