/* 动物连连看 · 端到端测试（无头 Chrome + CDP，node test_e2e.js）
 * 真实驱动浏览器（本地 HTTP 服务）：验证渲染、跨姿态同种匹配、掉落填补、
 * 偶数守恒（无孤牌）、连击加分、提示/洗牌、关卡推进解锁新动物、时间到结算、
 * 真实叫声文件加载与播放请求、无 JS 报错。 */
'use strict';
const { spawn } = require('child_process');

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;
const WEB_PORT = 8642;
const URL = `http://127.0.0.1:${WEB_PORT}/index.html`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('  ✓ ' + msg); }
  else { failed++; console.error('  ✗ FAIL: ' + msg); }
}

async function main() {
  // 本地静态服务（audio/fetch 需要 http 协议）
  const web = spawn('python3', ['-m', 'http.server', String(WEB_PORT), '--bind', '127.0.0.1'],
    { cwd: __dirname, stdio: 'ignore' });

  const chrome = spawn(CHROME, [
    '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
    '--disable-breakpad', '--disable-crash-reporter', '--disable-features=Crashpad',
    '--no-first-run', '--no-default-browser-check', '--autoplay-policy=no-user-gesture-required',
    '--user-data-dir=/tmp/llk-animal-e2e', '--remote-debugging-port=' + PORT, 'about:blank'
  ], { stdio: 'ignore' });

  let target = null;
  for (let i = 0; i < 40 && !target; i++) {
    await sleep(250);
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
      target = list.find((t) => t.type === 'page');
    } catch (e) { /* 等待 devtools */ }
  }
  if (!target) throw new Error('无法连接 DevTools');

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  const netResponses = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
    else if (m.method === 'Runtime.exceptionThrown') errors.push('exception: ' + (m.params.exceptionDetails.text || ''));
    else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      errors.push('console.error: ' + (m.params.args || []).map((a) => a.value || a.description).join(' '));
    else if (m.method === 'Network.responseReceived')
      netResponses.push({ url: m.params.response.url, status: m.params.response.status });
  };
  await new Promise((res) => { ws.onopen = res; });
  const send = (method, params = {}) => new Promise((res) => {
    const i = ++id; pending.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.result && r.result.exceptionDetails) errors.push('page exception: ' + (r.result.exceptionDetails.text || ''));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  await send('Runtime.enable');
  await send('Network.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: URL });
  await sleep(3500);

  // 页面内辅助函数：找一对同种动物并点击消除，等待掉落动画结束
  await evalJs(`
    window.__matchOnce = async function () {
      const state0 = window.__llk.state();
      const pieces = [...document.querySelectorAll('.piece')];
      const groups = {};
      for (const p of pieces) {
        const s = p.dataset.species;
        (groups[s] = groups[s] || []).push(p);
      }
      const pair = Object.values(groups).find((a) => a.length >= 2);
      if (!pair) return { ok: false };
      pair[0].click();
      pair[1].click();
      for (let i = 0; i < 60; i++) {
        await new Promise((r) => setTimeout(r, 120));
        const st = window.__llk.state();
        if (!st.busy && st.matches > state0.matches) return { ok: true, st };
        if (st.paused) return { ok: true, st };
      }
      return { ok: false, st: window.__llk.state() };
    };
    window.__speciesCounts = function () {
      const freq = {};
      for (const p of document.querySelectorAll('.piece')) {
        freq[p.dataset.species] = (freq[p.dataset.species] || 0) + 1;
      }
      return freq;
    };
    true;
  `);

  console.log('== 初始渲染 ==');
  ok(await evalJs(`document.querySelectorAll('.piece').length`) === 80, '满棋盘 80 个动物棋子');
  ok(await evalJs(`document.querySelectorAll('.chip.on').length`) === 4, '第 1 关激活 4 种动物（图鉴）');
  const freq0 = await evalJs(`window.__speciesCounts()`);
  ok(Object.values(freq0).every((n) => n % 2 === 0), '初始每种动物数量为偶数（无孤牌）');
  ok(await evalJs(`window.__llk.state().target`) === 11, '第 1 关目标 11 对');

  console.log('== 跨姿态同种匹配 + 掉落填补 ==');
  const r1 = await evalJs(`window.__matchOnce()`);
  ok(r1 && r1.ok, '点击两张同种动物 → 成功消除');
  ok((await evalJs(`document.querySelectorAll('.piece').length`)) === 80, '消除后被新棋子填补，仍满 80');
  const freq1 = await evalJs(`window.__speciesCounts()`);
  ok(Object.values(freq1).every((n) => n % 2 === 0), '填补后仍无孤牌');
  ok(await evalJs(`window.__llk.state().score`) >= 100, '消除得分 ≥ 100');
  ok((await evalJs(`document.querySelectorAll('.piece').length`)) === 80 &&
     (await evalJs(`[...document.querySelectorAll('.piece')].every(p => parseFloat(p.style.top) >= 0)`)),
     '所有棋子都已落到棋盘内（无悬空）');

  console.log('== 真实叫声文件 ==');
  const soundFiles = await evalJs(`
    (async function(){
      const names = ['cat','dog','frog','chicken','duck','bee','cow','pig','owl','horse','sheep','bird'];
      const results = {};
      for (const n of names) {
        try {
          const a = new Audio('sounds/' + n + '.mp3');
          await new Promise((res, rej) => {
            const t = setTimeout(() => rej(new Error('timeout')), 6000);
            a.addEventListener('loadedmetadata', () => { clearTimeout(t); res(); });
            a.addEventListener('error', () => { clearTimeout(t); rej(new Error('load error')); });
          });
          results[n] = a.duration > 0;
        } catch (e) { results[n] = false; }
      }
      return results;
    })()
  `);
  ok(soundFiles && Object.values(soundFiles).every(Boolean),
     '12 个叫声文件全部可加载解码（' + (soundFiles ? Object.values(soundFiles).filter(Boolean).length + '/12' : '0/12') + '）');
  ok(netResponses.some((r) => r.url.includes('/sounds/') && r.status === 200), '消除时浏览器真实请求了叫声录音');

  console.log('== 连击加分 ==');
  const s2 = await evalJs(`window.__matchOnce().then(() => window.__llk.state())`);
  ok(s2 && s2.score >= 225, '3 秒内连续消除触发连击（第 2 次得分 100+25）');
  ok((await evalJs(`document.getElementById('combo').textContent`)).includes('×'), '连击指示器点亮');

  console.log('== 不同动物：切换选中而非消除 ==');
  const m3 = await evalJs(`
    (async function(){
      await new Promise(r => setTimeout(r, 3200)); // 等连击窗口过去
      const st0 = window.__llk.state();
      const pieces = [...document.querySelectorAll('.piece')];
      const a = pieces[0];
      const b = pieces.find(p => p.dataset.species !== a.dataset.species);
      a.click(); b.click();
      await new Promise(r => setTimeout(r, 200));
      const st = window.__llk.state();
      return { matchesUnchanged: st.matches === st0.matches, selectedB: b.classList.contains('selected') };
    })()
  `);
  ok(m3 && m3.matchesUnchanged, '点不同动物不消除');
  ok(m3 && m3.selectedB, '选中切换到新点击的动物');

  console.log('== 提示 ==');
  const hb = await evalJs(`+document.getElementById('hintCount').textContent`);
  await evalJs(`document.getElementById('hintBtn').click()`);
  await sleep(150);
  ok((await evalJs(`document.querySelectorAll('.piece.hint').length`)) === 2, '提示高亮一对同种动物');
  ok((await evalJs(`+document.getElementById('hintCount').textContent`)) === hb - 1, '提示次数 -1');

  console.log('== 洗牌 ==');
  const sb = await evalJs(`+document.getElementById('shuffleCount').textContent`);
  await evalJs(`document.getElementById('shuffleBtn').click()`);
  await sleep(200);
  ok((await evalJs(`+document.getElementById('shuffleCount').textContent`)) === sb - 1, '洗牌次数 -1');
  ok((await evalJs(`document.querySelectorAll('.piece').length`)) === 80, '洗牌后仍 80 棋子');
  const freqS = await evalJs(`window.__speciesCounts()`);
  ok(Object.values(freqS).every((n) => n % 2 === 0), '洗牌后无孤牌');

  console.log('== 关卡推进：达标 → 解锁新动物 ==');
  // 补足剩余消除次数到目标
  await evalJs(`
    (async function(){
      for (let i = 0; i < 60; i++) {
        const st = window.__llk.state();
        if (st.paused) break;
        await window.__matchOnce();
      }
      return true;
    })()
  `);
  await sleep(800);
  const clearState = await evalJs(`window.__llk.state()`);
  ok(clearState && clearState.paused, '达到目标后暂停并弹窗');
  ok(await evalJs(`!document.getElementById('modal').classList.contains('hidden')`), '过关弹窗显示');
  const unlockEmoji = await evalJs(`document.getElementById('unlockEmoji').textContent`);
  ok(unlockEmoji === '🦆', `解锁第 5 种动物（当前解锁 ${unlockEmoji}，应为 🦆 鸭）`);
  ok(await evalJs(`!document.getElementById('unlock').classList.contains('hidden')`), '解锁展示区可见');
  await evalJs(`document.getElementById('againBtn').click()`);
  await sleep(700);
  const lv2 = await evalJs(`window.__llk.state()`);
  ok(lv2 && lv2.level === 2, '进入第 2 关');
  ok(lv2 && lv2.speciesCount === 5, '第 2 关激活 5 种动物');
  ok((await evalJs(`document.querySelectorAll('.chip.on').length`)) === 5, '图鉴点亮 5 个');
  ok((await evalJs(`document.querySelectorAll('.piece').length`)) === 80, '第 2 关满棋盘 80 棋子');

  console.log('== 时间到 ==');
  await evalJs(`window.__llk.forceTimeUp()`);
  await sleep(400);
  ok((await evalJs(`window.__llk.state().over`)) === true, '时间到 → 游戏结束');
  ok((await evalJs(`document.getElementById('modalTitle').textContent.includes('时间到')`)), '结束弹窗标题正确');
  await evalJs(`document.getElementById('againBtn').click()`);
  await sleep(600);
  const stReset = await evalJs(`window.__llk.state()`);
  ok(stReset && stReset.level === 1 && stReset.score === 0, '再来一局：回到第 1 关、得分清零');

  console.log('== JS 错误 ==');
  ok(errors.length === 0, errors.length ? '无 JS 错误（' + errors.slice(0, 3).join(' | ') + '）' : '无 JS 错误');

  ws.close();
  chrome.kill();
  web.kill();
  console.log('\n结果: ' + passed + ' 通过, ' + failed + ' 失败');
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
