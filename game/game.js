'use strict';
/* Curling physics + game logic. Pure functions are exported for Node tests. */
const WORLD = { w: 420, h: 760, houseX: 210, houseY: 150, houseR: 86, stoneR: 17, hackY: 690, backY: 44, hogY: 300 };
const FRICTION = 52;          // px/s^2 deceleration on plain ice
const SWEEP_FACTOR = 0.42;    // sweeping cuts friction to 42%
const CURL = 9.5;             // lateral accel per unit spin at full grip
const RESTITUTION = 0.92;     // stone-stone bounciness

function speed(s) { return Math.hypot(s.vx, s.vy); }

function stepStone(s, dt, sweeping) {
  const v = speed(s);
  if (v <= 0) return s;
  const dec = FRICTION * (sweeping ? SWEEP_FACTOR : 1);
  // Curl: lateral acceleration, stronger as the stone slows (real curling behaviour),
  // reduced while sweeping (sweeping also straightens the path).
  const grip = Math.max(0, 1 - v / 420);
  const curlAccel = CURL * s.spin * (0.35 + grip) * (sweeping ? 0.35 : 1);
  const px = -s.vy / v, py = s.vx / v; // perpendicular to travel
  s.vx += px * curlAccel * dt;
  s.vy += py * curlAccel * dt;
  const nv = Math.max(0, speed(s) - dec * dt);
  const cur = speed(s) || 1;
  s.vx = s.vx / cur * nv; s.vy = s.vy / cur * nv;
  s.x += s.vx * dt; s.y += s.vy * dt;
  s.angle += s.spin * dt * (0.4 + nv / 300);
  s.spin *= Math.pow(0.55, dt); // spin decays
  if (nv < 2.2) { s.vx = 0; s.vy = 0; }
  return s;
}

function collide(a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const dist = Math.hypot(dx, dy), min = WORLD.stoneR * 2;
  if (dist === 0 || dist >= min) return false;
  const nx = dx / dist, ny = dy / dist;
  const overlap = (min - dist) / 2;
  a.x -= nx * overlap; a.y -= ny * overlap;
  b.x += nx * overlap; b.y += ny * overlap;
  const rvx = b.vx - a.vx, rvy = b.vy - a.vy;
  const along = rvx * nx + rvy * ny;
  if (along < 0) {
    const impulse = -(1 + RESTITUTION) * along / 2;
    a.vx -= impulse * nx; a.vy -= impulse * ny;
    b.vx += impulse * nx; b.vy += impulse * ny;
    // tangential friction transfers a little spin
    const tx = -ny, ty = nx;
    const tang = rvx * tx + rvy * ty;
    b.spin += tang * 0.004; a.spin -= tang * 0.004;
  }
  return true;
}

function inPlay(s) {
  return s.x > -WORLD.stoneR && s.x < WORLD.w + WORLD.stoneR && s.y > WORLD.backY - WORLD.stoneR;
}
function distToButton(s) { return Math.hypot(s.x - WORLD.houseX, s.y - WORLD.houseY); }

/* Score an end: only the team with the closest stone scores, one per stone
   closer than the opponent's best. Stones must touch the house. */
function scoreEnd(stones) {
  const live = stones.filter(s => s.active && distToButton(s) <= WORLD.houseR + WORLD.stoneR);
  if (!live.length) return { red: 0, blue: 0, winner: null };
  const sorted = [...live].sort((a, b) => distToButton(a) - distToButton(b));
  const winner = sorted[0].team;
  const oppBest = sorted.find(s => s.team !== winner);
  const limit = oppBest ? distToButton(oppBest) : Infinity;
  const pts = sorted.filter(s => s.team === winner && distToButton(s) < limit).length;
  return { red: winner === 'red' ? pts : 0, blue: winner === 'blue' ? pts : 0, winner };
}

/* AI chooses a throw: take out the best opposing stone if it sits in the house,
   otherwise draw toward the button with a guard sometimes. Returns {angle,power,spin}
   where angle is radians from straight up (negative = left). */
function aiThrow(stones, rng) {
  rng = rng || Math.random;
  const mine = stones.filter(s => s.active && s.team === 'blue');
  const theirs = stones.filter(s => s.active && s.team === 'red')
    .sort((a, b) => distToButton(a) - distToButton(b));
  const err = () => (rng() - 0.5) * 0.035;
  const throwAt = (tx, ty, extraPower) => {
    const dx = tx - WORLD.houseX, dy = WORLD.hackY - ty;
    const dist = Math.hypot(dx, dy);
    // speed needed so friction stops it near target: v = sqrt(2*a*d)
    const v = Math.sqrt(2 * FRICTION * dist) * extraPower;
    return { angle: Math.atan2(dx, dy) + err(), power: Math.max(0.05, Math.min(1, (v - 90) / 300)), spin: (rng() - 0.5) * 1.6 };
  };
  if (theirs.length && distToButton(theirs[0]) < WORLD.houseR && rng() < 0.75) {
    return throwAt(theirs[0].x, theirs[0].y, 1.22); // takeout weight
  }
  if (!mine.length && rng() < 0.3) return throwAt(WORLD.houseX + (rng() - 0.5) * 60, WORLD.houseY + 190, 0.97); // guard
  return throwAt(WORLD.houseX + (rng() - 0.5) * 46, WORLD.houseY + (rng() - 0.5) * 40, 1.0); // draw
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { WORLD, FRICTION, SWEEP_FACTOR, stepStone, collide, inPlay, distToButton, scoreEnd, aiThrow, speed };
}

/* ---------------- Browser game ---------------- */
if (typeof document !== 'undefined') {
  const canvas = document.getElementById('ice');
  const ctx = canvas.getContext('2d');
  const $ = id => document.getElementById(id);
  const STONES_PER_END = 4, TOTAL_ENDS = 3;
  let stones = [], turn = 'red', thrown = { red: 0, blue: 0 }, score = { red: 0, blue: 0 };
  let endNum = 1, phase = 'aim', aim = null, spinChoice = 1, sweeping = false, message = '';
  let lastT = 0, aiTimer = 0, sweepHeat = 0;

  function newStone(team) {
    return { team, x: WORLD.houseX, y: WORLD.hackY, vx: 0, vy: 0, spin: 0, angle: 0, active: true, thrown: false };
  }
  function resetEnd(first) {
    stones = []; thrown = { red: 0, blue: 0 }; turn = first; phase = 'aim'; aim = null;
    message = first === 'red' ? '老大先投：按住冰壶向下拉，松手投出' : 'AI 先投这一局';
    updateHud();
  }
  function resetGame() { score = { red: 0, blue: 0 }; endNum = 1; resetEnd('red'); }

  function currentStone() {
    let s = stones.find(s => !s.thrown);
    if (!s) { s = newStone(turn); stones.push(s); }
    return s;
  }
  function throwStone(angle, power, spin) {
    const s = currentStone();
    const v = 90 + power * 300;
    s.vx = Math.sin(angle) * v; s.vy = -Math.cos(angle) * v;
    s.spin = spin; s.thrown = true; thrown[turn]++;
    phase = 'rolling'; message = turn === 'red' ? '扫冰！按住扫冰按钮或空格' : 'AI 投出去了…';
    updateHud();
  }
  function allStopped() { return stones.every(s => !s.thrown || speed(s) === 0); }

  function finishThrow() {
    // remove stones that left play or never crossed the hog line (unless they hit another stone: simplified)
    for (const s of stones) if (s.thrown && !inPlay(s)) s.active = false;
    const done = thrown.red >= STONES_PER_END && thrown.blue >= STONES_PER_END;
    if (done) {
      const r = scoreEnd(stones);
      score.red += r.red; score.blue += r.blue;
      message = r.winner ? `第 ${endNum} 局：${r.winner === 'red' ? '老大' : 'AI'} 得 ${Math.max(r.red, r.blue)} 分` : `第 ${endNum} 局：空局`;
      phase = endNum >= TOTAL_ENDS ? 'over' : 'endDone';
      if (phase === 'over') message += score.red === score.blue ? ' · 平局！' : ` · ${score.red > score.blue ? '老大赢啦 🏆' : 'AI 赢了，再来一盘？'}`;
    } else {
      turn = turn === 'red' ? 'blue' : 'red';
      if (thrown[turn] >= STONES_PER_END) turn = turn === 'red' ? 'blue' : 'red';
      phase = 'aim'; aiTimer = 0;
      message = turn === 'red' ? '轮到老大投' : 'AI 思考中…';
    }
    updateHud();
  }

  function update(dt) {
    if (phase === 'rolling') {
      const steps = 4, sdt = dt / steps;
      for (let i = 0; i < steps; i++) {
        for (const s of stones) if (s.thrown && s.active) stepStone(s, sdt, sweeping && speed(s) > 0);
        for (let a = 0; a < stones.length; a++) for (let b = a + 1; b < stones.length; b++)
          if (stones[a].active && stones[b].active && stones[a].thrown && stones[b].thrown) collide(stones[a], stones[b]);
        for (const s of stones) { // side boards
          if (s.x < WORLD.stoneR) { s.x = WORLD.stoneR; s.vx = Math.abs(s.vx) * 0.55; }
          if (s.x > WORLD.w - WORLD.stoneR) { s.x = WORLD.w - WORLD.stoneR; s.vx = -Math.abs(s.vx) * 0.55; }
        }
      }
      sweepHeat = sweeping ? Math.min(1, sweepHeat + dt * 2) : Math.max(0, sweepHeat - dt * 2);
      if (allStopped()) finishThrow();
    } else if (phase === 'aim' && turn === 'blue') {
      aiTimer += dt;
      if (aiTimer > 0.9) { const t = aiThrow(stones); throwStone(t.angle, t.power, t.spin); }
    }
  }

  function drawStone(s) {
    if (!s.active) return;
    ctx.save(); ctx.translate(s.x, s.y);
    ctx.beginPath(); ctx.arc(2, 3, WORLD.stoneR, 0, 7); ctx.fillStyle = 'rgba(30,60,90,.25)'; ctx.fill();
    const g = ctx.createRadialGradient(-6, -7, 3, 0, 0, WORLD.stoneR);
    g.addColorStop(0, '#f4f7fa'); g.addColorStop(0.65, '#c3cedb'); g.addColorStop(1, '#8fa2b8');
    ctx.beginPath(); ctx.arc(0, 0, WORLD.stoneR, 0, 7); ctx.fillStyle = g; ctx.fill();
    ctx.lineWidth = 1.5; ctx.strokeStyle = '#6d8099'; ctx.stroke();
    ctx.rotate(s.angle);
    ctx.beginPath(); ctx.arc(0, 0, WORLD.stoneR * 0.58, 0, 7);
    ctx.fillStyle = s.team === 'red' ? '#e63950' : '#2470d8'; ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.9)';
    ctx.fillRect(-2.5, -WORLD.stoneR * 0.58, 5, WORLD.stoneR * 0.5); // handle marker shows spin
    ctx.restore();
  }

  function draw() {
    const W = WORLD.w, H = WORLD.h;
    const ice = ctx.createLinearGradient(0, 0, 0, H);
    ice.addColorStop(0, '#dceefb'); ice.addColorStop(0.5, '#eef7fd'); ice.addColorStop(1, '#d4e9f8');
    ctx.fillStyle = ice; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(120,170,215,.35)'; ctx.lineWidth = 1;
    for (let y = 30; y < H; y += 46) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
    // house rings
    const rings = [[WORLD.houseR, '#2470d8'], [WORLD.houseR * 0.66, '#ffffff'], [WORLD.houseR * 0.38, '#e63950'], [13, '#ffffff']];
    for (const [r, c] of rings) { ctx.beginPath(); ctx.arc(WORLD.houseX, WORLD.houseY, r, 0, 7); ctx.fillStyle = c; ctx.fill(); }
    ctx.strokeStyle = 'rgba(40,90,140,.5)';
    ctx.beginPath(); ctx.moveTo(WORLD.houseX, 0); ctx.lineTo(WORLD.houseX, H); ctx.stroke(); // centre line
    ctx.beginPath(); ctx.moveTo(0, WORLD.houseY); ctx.lineTo(W, WORLD.houseY); ctx.stroke(); // tee line
    ctx.strokeStyle = '#e63950'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(0, WORLD.hogY); ctx.lineTo(W, WORLD.hogY); ctx.stroke(); // hog line
    ctx.fillStyle = '#7aa7c9'; ctx.font = '12px system-ui';
    ctx.fillText('HOG LINE', 8, WORLD.hogY - 6);
    // hack
    ctx.fillStyle = '#39506b'; ctx.fillRect(WORLD.houseX - 26, WORLD.hackY + 20, 52, 8);
    // aim guide
    if (phase === 'aim' && turn === 'red' && aim) {
      const s = currentStone();
      ctx.save(); ctx.setLineDash([6, 7]); ctx.strokeStyle = 'rgba(230,57,80,.85)'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(s.x, s.y);
      // dotted predicted path with curl
      let sim = { x: s.x, y: s.y, vx: Math.sin(aim.angle) * (90 + aim.power * 300), vy: -Math.cos(aim.angle) * (90 + aim.power * 300), spin: spinChoice, angle: 0 };
      for (let i = 0; i < 90 && speed(sim) > 0; i++) { stepStone(sim, 1 / 30, false); ctx.lineTo(sim.x, sim.y); }
      ctx.stroke(); ctx.restore();
    }
    if (sweeping && phase === 'rolling') { // sweep glow in front of fastest stone
      const s = stones.filter(s => speed(s) > 0).sort((a, b) => speed(b) - speed(a))[0];
      if (s) { ctx.beginPath(); ctx.arc(s.x, s.y - 30, 30 + sweepHeat * 14, 0, 7); ctx.fillStyle = `rgba(255,190,60,${0.18 + sweepHeat * 0.25})`; ctx.fill(); }
    }
    for (const s of stones) drawStone(s);
    if (phase === 'aim') drawStone(currentStone());
  }

  function updateHud() {
    $('score').textContent = `老大 ${score.red} : ${score.blue} AI`;
    $('meta').textContent = `第 ${endNum}/${TOTAL_ENDS} 局 · 红壶剩 ${STONES_PER_END - thrown.red} · 蓝壶剩 ${STONES_PER_END - thrown.blue}`;
    $('msg').textContent = message;
    $('nextBtn').style.display = phase === 'endDone' || phase === 'over' ? '' : 'none';
    $('nextBtn').textContent = phase === 'over' ? '再来一盘' : '下一局';
    document.querySelectorAll('[data-spin]').forEach(b =>
      b.classList.toggle('on', Number(b.dataset.spin) === spinChoice));
  }

  function canvasPos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) * WORLD.w / r.width, y: (e.clientY - r.top) * WORLD.h / r.height };
  }
  let dragStart = null;
  canvas.addEventListener('pointerdown', e => {
    if (phase !== 'aim' || turn !== 'red') { sweeping = true; return; }
    dragStart = canvasPos(e); canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', e => {
    if (!dragStart) return;
    const p = canvasPos(e);
    const pullX = dragStart.x - p.x, pullY = p.y - dragStart.y; // pull down/back to throw up
    const power = Math.min(1, Math.max(0, pullY / 260));
    aim = { angle: Math.atan2(pullX, Math.max(40, pullY + 120)), power };
    $('power').style.width = (power * 100) + '%';
  });
  function endDrag() {
    sweeping = false;
    if (!dragStart) return;
    dragStart = null;
    if (aim && aim.power > 0.06) throwStone(aim.angle, aim.power, spinChoice);
    aim = null; $('power').style.width = '0%';
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  const sweepBtn = $('sweepBtn');
  const sweepOn = e => { e.preventDefault(); sweeping = true; sweepBtn.classList.add('on'); };
  const sweepOff = () => { sweeping = false; sweepBtn.classList.remove('on'); };
  sweepBtn.addEventListener('pointerdown', sweepOn);
  sweepBtn.addEventListener('pointerup', sweepOff);
  sweepBtn.addEventListener('pointerleave', sweepOff);
  window.addEventListener('keydown', e => { if (e.code === 'Space') { sweeping = true; e.preventDefault(); } });
  window.addEventListener('keyup', e => { if (e.code === 'Space') sweeping = false; });
  document.querySelectorAll('[data-spin]').forEach(b =>
    b.addEventListener('click', () => { spinChoice = Number(b.dataset.spin); updateHud(); }));
  $('nextBtn').addEventListener('click', () => {
    if (phase === 'over') resetGame();
    else { endNum++; resetEnd(endNum % 2 ? 'red' : 'blue'); }
  });
  $('restartBtn').addEventListener('click', resetGame);

  function frame(t) {
    const dt = Math.min(0.033, (t - lastT) / 1000 || 0.016); lastT = t;
    update(dt); draw();
    requestAnimationFrame(frame);
  }
  resetGame();
  requestAnimationFrame(frame);
}
