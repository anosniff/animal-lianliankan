/* ============================================================
 * 动物连连看 · 核心逻辑模块（纯函数，浏览器 / Node 通用）
 *
 * 规则（新版）：不限拐弯、无路径 —— 任意两张同种动物即可消除；
 * 消除后被新图案掉落填补，棋盘始终是满的。
 * ============================================================ */
(function (global) {
  'use strict';

  /** Fisher–Yates 洗牌 */
  function shuffle(arr) {
    for (var i = arr.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1));
      var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  /**
   * 分配每种动物的数量（必须为偶数，避免出现无法配对的孤牌）。
   * @param {number} cells        棋盘格子总数
   * @param {number} speciesCount 动物种类数
   * @returns {number[]} 每种动物的数量（和为 cells，全为偶数）
   */
  function buildCounts(cells, speciesCount) {
    var per = Math.max(2, 2 * Math.floor(cells / (2 * speciesCount)));
    var counts = [];
    for (var s = 0; s < speciesCount; s++) counts.push(per);
    var used = per * speciesCount;
    var i = 0;
    while (used + 2 <= cells) {
      counts[i % speciesCount] += 2;
      used += 2;
      i++;
    }
    return counts;
  }

  /**
   * 创建满棋盘（每格放一个动物编号 0..speciesCount-1）。
   */
  function createGrid(cols, rows, speciesCount) {
    var counts = buildCounts(cols * rows, speciesCount);
    var icons = [];
    counts.forEach(function (n, s) {
      for (var k = 0; k < n; k++) icons.push(s);
    });
    shuffle(icons);
    var grid = [];
    for (var r = 0; r < rows; r++) {
      grid.push(icons.slice(r * cols, r * cols + cols));
    }
    return grid;
  }

  /** 打乱棋盘上所有动物的位置（棋盘保持满） */
  function reshuffle(grid) {
    var icons = [];
    grid.forEach(function (row) { icons.push.apply(icons, row); });
    shuffle(icons);
    var cols = grid[0].length;
    var ng = [];
    for (var r = 0; r < grid.length; r++) {
      ng.push(icons.slice(r * cols, r * cols + cols));
    }
    return ng;
  }

  /**
   * 找第一对同种动物（任意位置，无需路径）。
   * @returns {[{r:number,c:number},{r:number,c:number}] | null}
   */
  function findFirstPair(grid) {
    var seen = {};
    for (var r = 0; r < grid.length; r++) {
      for (var c = 0; c < grid[r].length; c++) {
        var v = grid[r][c];
        if (seen[v]) return [{ r: seen[v].r, c: seen[v].c }, { r: r, c: c }];
        seen[v] = { r: r, c: c };
      }
    }
    return null;
  }

  /** 剩余格子数（本规则下始终等于 cols*rows） */
  function countRemaining(grid) {
    return grid.length * grid[0].length;
  }

  /** 统计每种动物的数量 */
  function countBySpecies(grid) {
    var freq = {};
    grid.forEach(function (row) {
      row.forEach(function (v) { freq[v] = (freq[v] || 0) + 1; });
    });
    return freq;
  }

  var api = {
    shuffle: shuffle,
    buildCounts: buildCounts,
    createGrid: createGrid,
    reshuffle: reshuffle,
    findFirstPair: findFirstPair,
    countRemaining: countRemaining,
    countBySpecies: countBySpecies
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;           // Node
  }
  global.AnimalLogic = api;         // 浏览器
})(typeof window !== 'undefined' ? window : globalThis);
