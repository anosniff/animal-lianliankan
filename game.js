/* ============================================================
 * 动物连连看 · 游戏主体
 * 创意来源：发明灵感「连连看游戏 - 故意掩饰和掩盖部分图形」
 * 演化版玩法：
 *   1. 图案是会动的动物，同种动物有不同姿态（翻转/倾斜），需识别出同种
 *   2. 不限拐弯、无路径 —— 任意两张同种动物即可消除
 *   3. 消除后新图案掉落填补，棋盘永远是满的
 *   4. 关卡制：每过一关解锁一种新动物 + 它的特征叫声（Web Audio 合成）
 * ============================================================ */
(function () {
  'use strict';

  var Logic = window.AnimalLogic;
  if (!Logic) throw new Error('logic.js 未加载');

  var COLS = 10, ROWS = 8;
  var MATCH_WINDOW = 3000;   // 连击判定窗口（毫秒）

  // ---- 动物图鉴（解锁顺序即关卡顺序）----
  // file: 真实录音（Freesound CC0，见 README 声音来源）；call: Web Audio 合成兜底
  var SPECIES = [
    { emoji: '🐱', name: '猫', file: 'sounds/cat.mp3', call: catCall },
    { emoji: '🐶', name: '狗', file: 'sounds/dog.mp3', call: dogCall },
    { emoji: '🐸', name: '青蛙', file: 'sounds/frog.mp3', call: frogCall },
    { emoji: '🐔', name: '鸡', file: 'sounds/chicken.mp3', call: chickenCall },
    { emoji: '🦆', name: '鸭', file: 'sounds/duck.mp3', call: duckCall },
    { emoji: '🐝', name: '蜜蜂', file: 'sounds/bee.mp3', call: beeCall },
    { emoji: '🐮', name: '牛', file: 'sounds/cow.mp3', call: cowCall },
    { emoji: '🐷', name: '猪', file: 'sounds/pig.mp3', call: pigCall },
    { emoji: '🦉', name: '猫头鹰', file: 'sounds/owl.mp3', call: owlCall },
    { emoji: '🐴', name: '马', file: 'sounds/horse.mp3', call: horseCall },
    { emoji: '🐑', name: '羊', file: 'sounds/sheep.mp3', call: sheepCall },
    { emoji: '🐦', name: '小鸟', file: 'sounds/bird.mp3', call: birdCall }
  ];

  // ---- 姿态集（随关卡增加，识别难度递增）----
  // rx: 倾斜角度, mx: 水平翻转（-1 镜像）
  var POSE_SETS = [
    [{ rx: 0, mx: 1 }, { rx: 0, mx: -1 }],
    [{ rx: 0, mx: 1 }, { rx: 0, mx: -1 }, { rx: -16, mx: 1 }, { rx: 16, mx: 1 }],
    [{ rx: 0, mx: 1 }, { rx: 0, mx: -1 }, { rx: -16, mx: 1 }, { rx: 16, mx: 1 },
     { rx: -32, mx: -1 }, { rx: 32, mx: -1 }],
    [{ rx: 0, mx: 1 }, { rx: 0, mx: -1 }, { rx: -16, mx: 1 }, { rx: 16, mx: 1 },
     { rx: -32, mx: -1 }, { rx: 32, mx: -1 }, { rx: -46, mx: 1 }, { rx: 46, mx: 1 }]
  ];

  // ---- 运动样式（图案会动）----
  var MOTIONS = ['bob', 'sway', 'pulse'];

  // ---- 关卡配置 ----
  function levelConfig(level) {
    return {
      speciesCount: Math.min(3 + level, SPECIES.length),
      target: 10 + level,                                   // 本关需消除的对数
      time: 75,                                             // 秒
      poseSet: Math.min(3, Math.floor((level - 1) / 2))     // 姿态集索引
    };
  }
  function speedFactor(level) { return Math.max(0.6, 1 - (level - 1) * 0.05); }

  // ---- 状态 ----
  var level = 1;
  var cfg = levelConfig(1);
  var pieceGrid = [];      // pieceGrid[r][c] = piece | null（满棋盘）
  var selected = null;     // 当前选中的 piece
  var busy = false;        // 掉落动画期间锁定
  var paused = false;      // 弹窗期间暂停
  var over = false;        // 游戏结束
  var matches = 0;         // 本关已消除对数
  var totalMatches = 0;    // 累计消除对数
  var score = 0;
  var combo = 0;
  var lastMatchAt = 0;
  var timeLeft = 0;
  var lastTick = 0;
  var timerId = null;
  var hintsLeft = 3;
  var shufflesLeft = 3;
  var muted = false;
  var audioCtx = null;
  var nextId = 1;
  var modalMode = 'clear'; // 'clear' | 'over'

  // ---- DOM ----
  var $ = function (id) { return document.getElementById(id); };
  var els = {
    board: $('board'), speciesBar: $('speciesBar'),
    level: $('level'), time: $('time'), progress: $('progress'),
    score: $('score'), combo: $('combo'),
    hintBtn: $('hintBtn'), hintCount: $('hintCount'),
    shuffleBtn: $('shuffleBtn'), shuffleCount: $('shuffleCount'),
    soundBtn: $('soundBtn'), restartBtn: $('restartBtn'),
    modal: $('modal'), modalTitle: $('modalTitle'), stars: $('stars'),
    unlock: $('unlock'), unlockEmoji: $('unlockEmoji'), unlockName: $('unlockName'),
    playCallBtn: $('playCallBtn'),
    finalScore: $('finalScore'), finalTime: $('finalTime'), finalTotal: $('finalTotal'),
    againBtn: $('againBtn'), closeBtn: $('closeBtn'),
    toast: $('toast')
  };

  // ============================================================
  // 音效 —— 12 种动物特征叫声（Web Audio 纯合成，无音频文件）
  // ============================================================
  function ac() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    return audioCtx;
  }
  /** 滑音音符 */
  function tone(type, f0, f1, dur, peak, delay, glide) {
    if (muted) return;
    try {
      var ctx = ac();
      var t = ctx.currentTime + (delay || 0);
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, t);
      if (f1 && f1 !== f0) {
        if (glide === 'exp') o.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
        else o.frequency.linearRampToValueAtTime(f1, t + dur);
      }
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + Math.min(0.07, dur * 0.2));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + dur + 0.05);
    } catch (e) { /* 忽略 */ }
  }
  /** 带颤音（AM）的长音 —— 羊叫、蜂鸣 */
  function tremolo(type, freq, dur, peak, delay, rate) {
    if (muted) return;
    try {
      var ctx = ac();
      var t = ctx.currentTime + (delay || 0);
      var o = ctx.createOscillator(), g = ctx.createGain();
      var lfo = ctx.createOscillator(), lg = ctx.createGain();
      o.type = type; o.frequency.value = freq;
      lfo.frequency.value = rate;
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      lg.gain.value = peak * 0.6;
      lfo.connect(lg); lg.connect(g.gain);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + dur + 0.05);
      lfo.start(t); lfo.stop(t + dur + 0.05);
    } catch (e) { /* 忽略 */ }
  }
  /** 气嗓音（狗、鸭、猪的辅音部分） */
  function noiseBurst(dur, peak, delay, freq, q) {
    if (muted) return;
    try {
      var ctx = ac();
      var t = ctx.currentTime + (delay || 0);
      var len = Math.floor(ctx.sampleRate * dur);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
      var src = ctx.createBufferSource(); src.buffer = buf;
      var f = ctx.createBiquadFilter();
      f.type = 'bandpass'; f.frequency.value = freq || 500; f.Q.value = q || 1;
      var g = ctx.createGain();
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f); f.connect(g); g.connect(ctx.destination);
      src.start(t);
    } catch (e) { /* 忽略 */ }
  }

  function catCall() {          // 喵～
    tone('triangle', 780, 300, 0.42, 0.22, 0, 'exp');
    tone('sawtooth', 900, 340, 0.4, 0.05, 0, 'exp');
  }
  function dogCall() {          // 汪汪
    noiseBurst(0.12, 0.28, 0, 350, 1); tone('sine', 150, 110, 0.13, 0.3, 0);
    noiseBurst(0.1, 0.2, 0.24, 320, 1); tone('sine', 140, 100, 0.11, 0.2, 0.24);
  }
  function frogCall() {         // 呱呱
    tone('sine', 85, 85, 0.3, 0.2, 0);
    tone('square', 135, 115, 0.09, 0.13, 0);
    tone('square', 130, 110, 0.09, 0.13, 0.16);
  }
  function chickenCall() {      // 咯咯哒
    tone('triangle', 340, 260, 0.07, 0.16, 0);
    tone('triangle', 330, 250, 0.07, 0.15, 0.1);
    tone('triangle', 320, 240, 0.07, 0.14, 0.2);
  }
  function duckCall() {         // 嘎嘎
    tone('sawtooth', 260, 170, 0.13, 0.18, 0); noiseBurst(0.08, 0.1, 0, 900, 2);
    tone('sawtooth', 250, 165, 0.12, 0.15, 0.22); noiseBurst(0.07, 0.08, 0.22, 850, 2);
  }
  function beeCall() {          // 嗡嗡
    tremolo('sawtooth', 200, 0.55, 0.07, 0, 30);
    tone('sawtooth', 210, 190, 0.55, 0.05, 0);
  }
  function cowCall() {          // 哞～
    tone('triangle', 210, 130, 0.7, 0.26, 0, 'exp');
    tone('sine', 105, 65, 0.7, 0.12, 0, 'exp');
  }
  function pigCall() {          // 哼哼
    noiseBurst(0.09, 0.18, 0, 500, 1);
    tone('square', 240, 120, 0.16, 0.2, 0);
    noiseBurst(0.08, 0.12, 0.32, 450, 1);
    tone('square', 220, 110, 0.14, 0.14, 0.32);
  }
  function owlCall() {          // 咕咕
    tone('sine', 340, 330, 0.24, 0.22, 0);
    tone('sine', 305, 295, 0.3, 0.2, 0.3);
  }
  function horseCall() {        // 嘶～
    noiseBurst(0.06, 0.1, 0, 1100, 3);
    tone('sawtooth', 480, 230, 0.22, 0.15, 0, 'exp');
    tone('sawtooth', 300, 170, 0.32, 0.14, 0.2, 'exp');
  }
  function sheepCall() {        // 咩～
    tremolo('triangle', 260, 0.5, 0.2, 0, 9);
    tone('triangle', 250, 190, 0.5, 0.1, 0);
  }
  function birdCall() {         // 啾啾啾
    tone('sine', 2600, 3400, 0.08, 0.11, 0);
    tone('sine', 2800, 3700, 0.07, 0.1, 0.11);
    tone('sine', 2400, 3300, 0.08, 0.1, 0.22);
  }

  function sfxClick() { tone('sine', 620, 620, 0.05, 0.06, 0); }
  function sfxDenied() { tone('sine', 210, 190, 0.09, 0.08, 0); }
  function sfxLevelUp() {
    [523, 659, 784, 1046].forEach(function (f, i) { tone('triangle', f, f, 0.16, 0.12, i * 0.12); });
  }
  function sfxOver() {
    tone('sawtooth', 320, 160, 0.5, 0.14, 0);
    tone('sawtooth', 240, 120, 0.6, 0.12, 0.3);
  }

  // ============================================================
  // 动物叫声播放：优先本地真实录音（sounds/*.mp3），失败时合成音兜底
  // ============================================================
  var audioCache = {};
  function playAnimalCall(idx) {
    if (muted) return;
    var sp = SPECIES[idx];
    try {
      var a = audioCache[sp.file];
      if (!a) {
        a = new Audio(sp.file);
        a.preload = 'auto';
        audioCache[sp.file] = a;
      }
      a.currentTime = 0;
      var p = a.play();
      if (p && p.catch) p.catch(function () { sp.call(); });
    } catch (e) {
      sp.call(); // 文件缺失等异常 → 合成音兜底
    }
  }

  // ============================================================
  // 棋子（piece）渲染
  // ============================================================
  function randomPose() {
    var set = POSE_SETS[cfg.poseSet];
    return Math.floor(Math.random() * set.length);
  }

  function makePieceEl(piece, spawnAbove, aboveRows) {
    var el = document.createElement('div');
    el.className = 'piece';
    el.dataset.species = piece.species;
    el.style.width = (100 / COLS) + '%';
    el.style.height = (100 / ROWS) + '%';
    el.style.left = (piece.c * 100 / COLS) + '%';
    el.style.top = spawnAbove
      ? (-aboveRows * 100 / ROWS) + '%'
      : (piece.r * 100 / ROWS) + '%';

    var pose = document.createElement('span');
    pose.className = 'pose';
    var p = POSE_SETS[cfg.poseSet][piece.pose];
    pose.style.transform = 'rotate(' + p.rx + 'deg) scaleX(' + p.mx + ')';

    var motion = document.createElement('span');
    var mtype = MOTIONS[Math.floor(Math.random() * MOTIONS.length)];
    motion.className = 'motion ' + mtype;
    var dur = (1.1 + Math.random() * 0.9) * speedFactor(level);
    motion.style.animationDuration = dur.toFixed(2) + 's';
    motion.style.animationDelay = (-Math.random() * dur).toFixed(2) + 's';
    motion.textContent = SPECIES[piece.species].emoji;

    pose.appendChild(motion);
    el.appendChild(pose);
    el.addEventListener('click', function () { onPieceClick(piece); });
    els.board.appendChild(el);
    piece.el = el;

    if (spawnAbove) {
      // 强制回流后落到目标位置，触发 transition 掉落动画
      void el.offsetWidth;
      el.style.top = (piece.r * 100 / ROWS) + '%';
    }
  }

  function spawnPiece(r, c, species, aboveRows) {
    var piece = { id: nextId++, r: r, c: c, species: species, pose: randomPose(), el: null };
    makePieceEl(piece, true, aboveRows);
    return piece;
  }

  function positionPiece(p) {
    p.el.style.left = (p.c * 100 / COLS) + '%';
    p.el.style.top = (p.r * 100 / ROWS) + '%';
  }

  // ============================================================
  // 关卡 / 棋盘
  // ============================================================
  function toNums() {
    return pieceGrid.map(function (row) {
      return row.map(function (p) { return p ? p.species : -1; });
    });
  }

  function buildSpeciesBar() {
    els.speciesBar.innerHTML = '';
    SPECIES.forEach(function (sp, i) {
      var chip = document.createElement('div');
      chip.className = 'chip' + (i < cfg.speciesCount ? ' on' : ' locked');
      if (i === cfg.speciesCount - 1) chip.classList.add('new');
      var e = document.createElement('span');
      e.className = 'chip-emoji';
      e.textContent = i < cfg.speciesCount ? sp.emoji : '🔒';
      var n = document.createElement('span');
      n.className = 'chip-name';
      n.textContent = i < cfg.speciesCount ? sp.name : '???';
      chip.appendChild(e); chip.appendChild(n);
      els.speciesBar.appendChild(chip);
    });
  }

  function newLevel(lv) {
    level = lv;
    cfg = levelConfig(level);
    matches = 0;
    combo = 0;
    lastMatchAt = 0;
    selected = null;
    busy = false;
    paused = false;
    over = false;
    timeLeft = cfg.time;
    hintsLeft = 3;
    shufflesLeft = 3;
    stopCountdown();

    // 满棋盘
    els.board.innerHTML = '';
    pieceGrid = [];
    var nums = Logic.createGrid(COLS, ROWS, cfg.speciesCount);
    for (var r = 0; r < ROWS; r++) {
      pieceGrid.push([]);
      for (var c = 0; c < COLS; c++) {
        var piece = { id: nextId++, r: r, c: c, species: nums[r][c], pose: randomPose(), el: null };
        makePieceEl(piece, false, 0);
        pieceGrid[r].push(piece);
      }
    }
    buildSpeciesBar();
    updateStats();
    renderTime();
    els.modal.classList.add('hidden');
    if (level > 1) {
      var sp = SPECIES[cfg.speciesCount - 1];
      toast('新动物解锁：' + sp.emoji + ' ' + sp.name + '，听它的叫声！');
      setTimeout(function () { playAnimalCall(cfg.speciesCount - 1); }, 500);
    }
  }

  function updateStats() {
    els.level.textContent = level;
    els.progress.textContent = matches + '/' + cfg.target;
    els.score.textContent = score;
    els.combo.textContent = combo > 1 ? '×' + combo : '—';
    els.hintCount.textContent = hintsLeft;
    els.shuffleCount.textContent = shufflesLeft;
  }

  function renderTime() {
    var s = Math.ceil(timeLeft);
    els.time.textContent = s + 's';
    els.time.classList.toggle('low', s <= 10);
  }

  function startCountdown() {
    if (timerId) return;
    lastTick = Date.now();
    timerId = setInterval(function () {
      var now = Date.now();
      timeLeft -= (now - lastTick) / 1000;
      lastTick = now;
      if (timeLeft <= 0) { timeLeft = 0; renderTime(); gameOver(); }
      renderTime();
    }, 250);
  }
  function stopCountdown() {
    clearInterval(timerId);
    timerId = null;
  }

  // ============================================================
  // 交互：选择 / 消除 / 掉落填补
  // ============================================================
  function onPieceClick(piece) {
    if (busy || paused || over) return;
    if (!timerId) startCountdown();
    sfxClick();
    if (!selected) {
      selected = piece;
      piece.el.classList.add('selected');
      return;
    }
    if (selected === piece) {
      piece.el.classList.remove('selected');
      selected = null;
      return;
    }
    if (selected.species === piece.species) {
      doMatch(selected, piece);
    } else {
      // 识别错了：切换选中目标
      selected.el.classList.remove('selected');
      selected = piece;
      piece.el.classList.add('selected');
      sfxDenied();
    }
  }

  function doMatch(a, b) {
    busy = true;
    selected = null;
    var now = Date.now();
    combo = (now - lastMatchAt < MATCH_WINDOW) ? combo + 1 : 1;
    lastMatchAt = now;
    matches++;
    totalMatches++;
    score += 100 + (combo - 1) * 25;
    updateStats();

    playAnimalCall(a.species);        // 特征叫声（真实录音）
    a.el.classList.remove('selected');
    a.el.classList.add('pop');
    b.el.classList.add('pop');

    setTimeout(function () {
      pieceGrid[a.r][a.c] = null;
      pieceGrid[b.r][b.c] = null;
      a.el.remove();
      b.el.remove();
      refill([a, b]);
      setTimeout(function () { busy = false; }, 430);
      if (matches >= cfg.target) levelClear();
    }, 240);
  }

  /** 掉落填补：空格上方的动物下坠，顶部成对补入同种新动物（保证无孤牌） */
  function refill(removed) {
    var cols = {};
    removed.forEach(function (p) { cols[p.c] = (cols[p.c] || 0) + 1; });
    var newSpecies = Math.floor(Math.random() * cfg.speciesCount);

    Object.keys(cols).forEach(function (ck) {
      var c = +ck;
      var rest = [];
      for (var r = 0; r < ROWS; r++) {
        var p = pieceGrid[r][c];
        if (p && removed.indexOf(p) === -1) rest.push(p);
      }
      var row = ROWS - 1;
      for (var i = rest.length - 1; i >= 0; i--) {
        var p = rest[i];
        if (p.r !== row) {
          pieceGrid[p.r][p.c] = null;
          p.r = row;
          pieceGrid[row][c] = p;
          positionPiece(p);
        }
        row--;
      }
      while (row >= 0) {
        var np = spawnPiece(row, c, newSpecies, row + 1);
        pieceGrid[row][c] = np;
        row--;
      }
    });
  }

  // ============================================================
  // 道具
  // ============================================================
  function useHint() {
    if (busy || paused || over) return;
    if (hintsLeft <= 0) { toast('提示次数已用完'); return; }
    var pair = Logic.findFirstPair(toNums());
    if (!pair) { toast('没有可配对的动物'); return; }
    hintsLeft--;
    updateStats();
    var pa = pieceGrid[pair[0].r][pair[0].c];
    var pb = pieceGrid[pair[1].r][pair[1].c];
    [pa, pb].forEach(function (p) {
      p.el.classList.add('hint');
      setTimeout(function () { p.el.classList.remove('hint'); }, 1500);
    });
  }

  function useShuffle() {
    if (busy || paused || over) return;
    if (shufflesLeft <= 0) { toast('洗牌次数已用完'); return; }
    shufflesLeft--;
    updateStats();
    var nums = Logic.reshuffle(toNums());
    for (var r = 0; r < ROWS; r++) {
      for (var c = 0; c < COLS; c++) {
        var p = pieceGrid[r][c];
        p.species = nums[r][c];
        p.el.dataset.species = p.species;
        p.el.querySelector('.motion').textContent = SPECIES[p.species].emoji;
        p.el.classList.remove('spin');
        void p.el.offsetWidth;
        p.el.classList.add('spin');
      }
    }
  }

  // ============================================================
  // 弹窗 / 过关 / 失败
  // ============================================================
  var toastTimer = null;
  function toast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { els.toast.classList.add('hidden'); }, 2200);
  }

  function levelClear() {
    stopCountdown();
    paused = true;
    modalMode = 'clear';
    score += Math.max(0, Math.ceil(timeLeft)) * 5;
    updateStats();
    sfxLevelUp();

    var stars = Math.ceil(timeLeft) > 40 ? 3 : (Math.ceil(timeLeft) > 20 ? 2 : 1);
    els.modalTitle.textContent = '🎉 第 ' + level + ' 关通过！';
    els.stars.innerHTML = '';
    for (var i = 0; i < 3; i++) {
      var s = document.createElement('span');
      s.textContent = i < stars ? '⭐' : '☆';
      els.stars.appendChild(s);
    }
    els.finalScore.textContent = '⭐ ×' + stars;
    els.finalTime.textContent = Math.max(0, Math.ceil(timeLeft)) + 's';
    els.finalTotal.textContent = score;

    var nextIdx = cfg.speciesCount;
    if (nextIdx < SPECIES.length) {
      var sp = SPECIES[nextIdx];
      els.unlock.classList.remove('hidden');
      els.unlockEmoji.textContent = sp.emoji;
      els.unlockName.textContent = sp.name;
      els.playCallBtn.dataset.callIdx = nextIdx;
    } else {
      els.unlock.classList.add('hidden');
    }
    els.againBtn.textContent = '下一关 ➜';
    setTimeout(function () { els.modal.classList.remove('hidden'); }, 450);
    if (nextIdx < SPECIES.length) setTimeout(function () { playAnimalCall(nextIdx); }, 1000);
  }

  function gameOver() {
    if (paused || over) return;
    stopCountdown();
    over = true;
    paused = true;
    modalMode = 'over';
    sfxOver();
    els.modalTitle.textContent = '⏰ 时间到！';
    els.stars.innerHTML = '<span>⏰</span>';
    els.unlock.classList.add('hidden');
    els.finalScore.textContent = '第 ' + level + ' 关';
    els.finalTime.textContent = totalMatches + ' 对';
    els.finalTotal.textContent = score;
    els.againBtn.textContent = '再来一局';
    els.modal.classList.remove('hidden');
  }

  function continueFromModal() {
    els.modal.classList.add('hidden');
    if (modalMode === 'clear') newLevel(level + 1);
    else { score = 0; totalMatches = 0; newLevel(1); }
  }

  // ============================================================
  // 事件
  // ============================================================
  els.hintBtn.addEventListener('click', useHint);
  els.shuffleBtn.addEventListener('click', useShuffle);
  els.restartBtn.addEventListener('click', function () {
    if (busy) return;
    score = 0; totalMatches = 0; newLevel(1);
  });
  els.againBtn.addEventListener('click', continueFromModal);
  els.closeBtn.addEventListener('click', function () { els.modal.classList.add('hidden'); });
  els.playCallBtn.addEventListener('click', function () {
    var idx = parseInt(els.playCallBtn.dataset.callIdx || '0', 10);
    playAnimalCall(idx);
  });
  els.soundBtn.addEventListener('click', function () {
    muted = !muted;
    els.soundBtn.textContent = muted ? '🔇' : '🔊';
  });
  document.addEventListener('pointerdown', function () {
    if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  });

  // 测试钩子（无 UI 副作用）
  window.__llk = {
    state: function () {
      return { level: level, matches: matches, score: score, timeLeft: timeLeft,
               busy: busy, paused: paused, over: over, modalMode: modalMode,
               speciesCount: cfg.speciesCount, target: cfg.target };
    },
    forceTimeUp: function () { timeLeft = 0; gameOver(); }
  };

  newLevel(1);
})();
