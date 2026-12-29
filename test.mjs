import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { WORLD, stepStone, collide, scoreEnd, aiThrow, speed } = require('./game/game.js');
let pass = 0, fail = 0;
const ok = (name, cond) => { cond ? pass++ : fail++; console.log((cond ? 'PASS' : 'FAIL') + ' ' + name); };
const stone = (team, x, y, vx = 0, vy = 0, spin = 0) =>
  ({ team, x, y, vx, vy, spin, angle: 0, active: true, thrown: true });

// 1. Friction stops a stone; sweeping makes it travel farther
function travel(sweep) {
  const s = stone('red', WORLD.houseX, WORLD.hackY, 0, -320);
  for (let i = 0; i < 60 * 30 && speed(s) > 0; i++) stepStone(s, 1 / 60, sweep);
  return WORLD.hackY - s.y;
}
ok('stone stops under friction', travel(false) > 300 && travel(false) < 1400);
ok('sweeping extends travel', travel(true) > travel(false) * 1.5);

// 2. Spin curls the path sideways; no spin goes straight
function curlX(spin) {
  const s = stone('red', WORLD.houseX, WORLD.hackY, 0, -330, spin);
  for (let i = 0; i < 60 * 30 && speed(s) > 0; i++) stepStone(s, 1 / 60, false);
  return s.x - WORLD.houseX;
}
ok('right spin curls right', curlX(1.6) > 8);
ok('left spin curls left', curlX(-1.6) < -8);
ok('no spin stays straight', Math.abs(curlX(0)) < 0.01);

// 3. Head-on collision transfers momentum (takeout)
{
  const a = stone('red', 210, 300, 0, -260), b = stone('blue', 210, 268);
  let hit = false;
  for (let i = 0; i < 120; i++) { stepStone(a, 1 / 60, false); stepStone(b, 1 / 60, false); hit = collide(a, b) || hit; }
  ok('collision happens', hit);
  ok('target stone knocked away', b.y < 240);
  ok('shooter slows after hit', speed(a) < 120);
}

// 4. Scoring: closest team scores per stone inside opponent best
{
  const stones = [
    stone('red', WORLD.houseX, WORLD.houseY + 10),
    stone('red', WORLD.houseX + 30, WORLD.houseY),
    stone('blue', WORLD.houseX, WORLD.houseY + 55),
    stone('blue', WORLD.houseX, WORLD.houseY + 300), // outside house
  ];
  const r = scoreEnd(stones);
  ok('red scores 2', r.red === 2 && r.blue === 0 && r.winner === 'red');
  ok('empty house = blank end', scoreEnd([stone('red', 10, 700)]).winner === null);
}

// 5. AI throw is sane, and a full simulated end completes
{
  const t = aiThrow([], () => 0.5);
  ok('ai throw in range', t.power > 0 && t.power <= 1 && Math.abs(t.angle) < 0.6);
  const stones = [];
  for (let i = 0; i < 8; i++) {
    const team = i % 2 ? 'blue' : 'red';
    const th = team === 'blue' ? aiThrow(stones) : { angle: (Math.random() - 0.5) * 0.05, power: 0.5, spin: 1 };
    const v = 90 + th.power * 300;
    stones.push(stone(team, WORLD.houseX, WORLD.hackY, Math.sin(th.angle) * v, -Math.cos(th.angle) * v, th.spin));
    for (let k = 0; k < 60 * 25 && stones.some(s => speed(s) > 0); k++) {
      for (const s of stones) stepStone(s, 1 / 60, false);
      for (let a = 0; a < stones.length; a++) for (let b = a + 1; b < stones.length; b++) collide(stones[a], stones[b]);
    }
  }
  ok('simulated end: all stones stop', stones.every(s => speed(s) === 0));
  const r = scoreEnd(stones);
  ok('simulated end scores validly', r.red + r.blue <= 4);
  console.log('  simulated end score:', JSON.stringify(r));
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
