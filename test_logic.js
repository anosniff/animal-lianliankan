/* 动物连连看 · 核心逻辑单元测试（node test_logic.js） */
'use strict';
const Logic = require('./logic.js');

let passed = 0, failed = 0;
function ok(cond, msg) {
  if (cond) { passed++; console.log('  ✓ ' + msg); }
  else { failed++; console.error('  ✗ FAIL: ' + msg); }
}
function eq(a, b, msg) { ok(JSON.stringify(a) === JSON.stringify(b), msg + ' => ' + JSON.stringify(a)); }

console.log('== 数量分配（必须全偶数，否则会出现孤牌）==');
{
  for (const [cells, n] of [[80, 4], [80, 5], [80, 6], [80, 12], [80, 7], [80, 11]]) {
    const counts = Logic.buildCounts(cells, n);
    eq(counts.length, n, `buildCounts(${cells},${n}) 返回 ${n} 项`);
    eq(counts.reduce((a, b) => a + b, 0), cells, `数量总和 = ${cells}`);
    ok(counts.every(v => v % 2 === 0 && v >= 2), `全部为 ≥2 的偶数`);
  }
  const c12 = Logic.buildCounts(80, 12);
  ok(c12.every(v => v > 0), '12 种动物时每种都出现');
}

console.log('== 棋盘生成 ==');
{
  const g = Logic.createGrid(10, 8, 4);
  eq(Logic.countRemaining(g), 80, '满棋盘 80 格');
  ok(g.every(row => row.every(v => v >= 0 && v < 4)), '编号全部合法');
  const freq = Logic.countBySpecies(g);
  ok(Object.values(freq).every(n => n % 2 === 0), '每种数量为偶数');
}

console.log('== 找同种对（无路径限制）==');
{
  const g = [[1, 2, 3], [4, 5, 6], [7, 8, 1]];
  const pair = Logic.findFirstPair(g);
  ok(pair !== null, '任意位置同种即可配对');
  eq(pair[0], { r: 0, c: 0 }, '第一张在 (0,0)');
  eq(pair[1], { r: 2, c: 2 }, '配对的另一张在 (2,2) —— 中间隔着牌也能消');

  const g2 = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  ok(Logic.findFirstPair(g2) === null, '全不同时无可配对');
}

console.log('== 洗牌 ==');
{
  const g = [[1, 2, 3], [4, 5, 6], [7, 8, 9]];
  const ng = Logic.reshuffle(g);
  eq(Logic.countRemaining(ng), 9, '洗牌后仍是满棋盘');
  const a = g.flat().sort((x, y) => x - y).join(',');
  const b = ng.flat().sort((x, y) => x - y).join(',');
  eq(a, b, '洗牌不改变动物种类集合');
}

console.log('== 模拟「消除 → 成对补充」数量守恒 ==');
{
  // 模拟：任意两对消除后，以「成对补入」策略补充，永远不会出现孤牌
  let g = Logic.createGrid(10, 8, 6);
  for (let round = 0; round < 500; round++) {
    const pair = Logic.findFirstPair(g);
    if (!pair) break;
    // 消除
    g[pair[0].r][pair[0].c] = -1;
    g[pair[1].r][pair[1].c] = -1;
    // 成对补入同一种新动物
    const sp = Math.floor(Math.random() * 6);
    const empties = [];
    for (let r = 0; r < 8; r++) for (let c = 0; c < 10; c++) if (g[r][c] === -1) empties.push([r, c]);
    empties.forEach(([r, c]) => { g[r][c] = sp; });
    // 每轮结束所有出现中的动物数量必须为偶数
    const freq = Logic.countBySpecies(g);
    ok(Object.values(freq).every(n => n % 2 === 0), `第 ${round} 轮后无孤牌`);
    if (round >= 30) break;
  }
}

console.log('\n结果: ' + passed + ' 通过, ' + failed + ' 失败');
process.exit(failed ? 1 : 0);
