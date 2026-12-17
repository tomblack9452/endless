import { Scene } from 'three';
import { describe, expect, it } from 'vitest';
import { CONFIG } from '../src/core/config';
import { lateralSpeedAt, speedAt } from '../src/world/difficulty';
import { LivePalette } from '../src/world/palette';
import { ROOM_IDS, type RoomId } from '../src/world/interior';
import { World } from '../src/world/world';
import { PRACTICE_SEED } from '../src/ui/onboarding';
import { weeklyRun } from '../src/world/courses';

// Fairness: every course must be survivable. A simple autopilot follows the
// safe lane the generator records (steering at the normal limit, no boost)
// from the start of each theme across two loops, for a handful of seeds. Any
// crash or fall is a generator bug.

const SEEDS = [1, 7, 42, 99, 314, 1234, 2024, 65535];
// Each theme across the first loops (incl. biomes), plus the second and last levels of the
// asteroid belt: its busier set pieces, and its hand-off to the ship.
const STARTS = [1, 4, 7, 10, 13, 14, 15, 16, 19, 22];
const SECONDS = 40;
const DT = 1 / 60;

interface Hooked {
  row(d: number): void;
  lane: number;
  shipX: number;
}

function drive(
  seed: number,
  level: number,
  autopilot = true,
  room: RoomId | null = null,
  seconds = SECONDS,
  gates = false,
): { crashed: boolean; at: number; room: string; hazards: number; gates: number; risks: number } {
  const world = new World(new Scene(), new LivePalette());
  world.devRoom = room;
  world.gateRuns = gates;
  const hooked = world as unknown as Hooked;
  // Record the lane at each generated row.
  const lanes: [number, number][] = [];
  const row = hooked.row.bind(world);
  hooked.row = (d: number) => {
    row(d);
    lanes.push([d, hooked.lane]);
    if (lanes.length > 600) lanes.shift();
  };
  const startScore = Math.max(0, (level - 1) * CONFIG.score.levelLength - 60);
  world.reset(CONFIG.field.startClearance, true, startScore, seed);
  const runStart = world.distance - startScore / CONFIG.score.pointsPerUnit;

  const laneAt = (d: number): number => {
    let best = hooked.shipX;
    let gap = Infinity;
    for (const [rd, x] of lanes) {
      const g = Math.abs(rd - d);
      if (g < gap) {
        gap = g;
        best = x;
      }
    }
    return best;
  };

  let eased = 0; // steering as the ship eases into it

  for (let t = 0; t < seconds; t += DT) {
    const score = (world.distance - runStart) * CONFIG.score.pointsPerUnit;
    const speed = speedAt(score);
    const steer = autopilot ? Math.max(-1, Math.min(1, (laneAt(world.distance + 3) - hooked.shipX) * 1.5)) : 0;
    const prev = world.distance;
    eased += (steer - eased) * (1 - Math.exp(-CONFIG.steering.response * (world.onIce() ? CONFIG.hazards.ice.grip : 1) * DT));
    world.advance(DT, speed, eased * lateralSpeedAt(speed));
    if (world.overPit() || world.inLava() || world.hitTest(prev))
      return { crashed: true, at: Math.round(score), room: world.roomName, hazards: 0, gates: 0, risks: 0 };
  }
  const w = world as unknown as { iceLakes: unknown[]; lavaLakes: unknown[]; lavaBombs: { count: number } };
  const gateCount = world.gateLog.reduce((n, g) => n + g.gates, 0);
  return { crashed: false, at: 0, room: '', hazards: w.iceLakes.length + w.lavaLakes.length + w.lavaBombs.count, gates: gateCount, risks: world.riskLanes };
}

describe('course fairness', () => {
  it('the harness notices crashes (a ship that never steers hits something)', () => {
    const crashes = SEEDS.filter((seed) => drive(seed, 4, false).crashed).length;
    expect(crashes).toBeGreaterThan(0);
  });

  for (const level of STARTS) {
    it(`level ${level} is survivable for every seed`, () => {
      for (const seed of SEEDS) {
        const r = drive(seed, level);
        expect(r.crashed, `seed ${seed} crashed at score ${r.at} ${r.room ? `in ${r.room}` : ''}`).toBe(false);
      }
    });
  }
});

// Every ship room on its own (each one back to back), at the hardest level
// of the ship, for a few seeds.
describe('every room', () => {
  for (const room of ROOM_IDS.filter((r) => r !== 'corridor')) {
    it(`${room} is survivable`, () => {
      for (const seed of SEEDS.slice(0, 4)) {
        const r = drive(seed, 9, true, room, 30);
        expect(r.crashed, `seed ${seed} crashed at score ${r.at} in ${r.room}`).toBe(false);
      }
    });
  }
});

// Other routes: canyon splits (the upper or lower branch) and bridges that
// fork must be survivable down the branch the lane doesn't take, too. This
// pilot takes it whenever there is one, looking well ahead (as a player would,
// seeing the fork from afar) so it has time to cross.
interface SplitHooked extends Hooked {
  altNow: number | null;
  altRoutes: number;
  chasmStart: number;
}

function driveAlt(
  seed: number,
  level: number,
  gates = false,
): { crashed: boolean; at: number; splits: number; chasms: number; risks: number; pickups: number } {
  const world = new World(new Scene(), new LivePalette());
  world.gateRuns = gates;
  let pickups = 0;
  const hooked = world as unknown as SplitHooked;
  const lanes: [number, number][] = [];
  const alts: [number, number][] = [];
  const chasms = new Set<number>();
  const row = hooked.row.bind(world);
  hooked.row = (d: number) => {
    row(d);
    lanes.push([d, hooked.lane]);
    if (hooked.chasmStart !== Infinity) chasms.add(hooked.chasmStart);
    alts.push([d, hooked.altNow ?? hooked.lane]);
    if (lanes.length > 800) {
      lanes.shift();
      alts.shift();
    }
  };
  const startScore = (level - 1) * CONFIG.score.levelLength;
  world.reset(CONFIG.field.startClearance, true, startScore, seed);
  const runStart = world.distance - startScore / CONFIG.score.pointsPerUnit;
  const at = (arr: [number, number][], d: number): number => {
    let best = hooked.shipX;
    let gap = Infinity;
    for (const [rd, x] of arr) {
      const g = Math.abs(rd - d);
      if (g < gap) {
        gap = g;
        best = x;
      }
    }
    return best;
  };
  let eased = 0; // steering as the ship eases into it
  for (let t = 0; t < SECONDS; t += DT) {
    const score = (world.distance - runStart) * CONFIG.score.pointsPerUnit;
    const speed = speedAt(score);
    // Head for the other route's offset from the lane at the nearest point it differs
    // (an offset, not a spot 50 units on: the lane itself moves in that distance).
    let target = at(lanes, world.distance + 3);
    for (const ahead of [3, 10, 20, 30, 40, 50]) {
      const off = at(alts, world.distance + ahead) - at(lanes, world.distance + ahead);
      if (Math.abs(off) > 0.5) {
        target += off;
        break;
      }
    }
    const steer = Math.max(-1, Math.min(1, (target - hooked.shipX) * 1.5));
    const prev = world.distance;
    eased += (steer - eased) * (1 - Math.exp(-CONFIG.steering.response * (world.onIce() ? CONFIG.hazards.ice.grip : 1) * DT));
    world.advance(DT, speed, eased * lateralSpeedAt(speed));
    pickups += world.collect(prev);
    if (world.overPit() || world.inLava() || world.hitTest(prev))
      return { crashed: true, at: Math.round(score), splits: hooked.altRoutes, chasms: chasms.size, risks: world.riskLanes, pickups };
  }
  return { crashed: false, at: 0, splits: hooked.altRoutes, chasms: chasms.size, risks: world.riskLanes, pickups };
}

describe('other routes', () => {
  for (const level of [4, 5, 6, 13, 15, 22, 24]) {
    it(`the other branch at level ${level} is survivable for every seed`, () => {
      let splits = 0;
      let chasms = 0;
      for (const seed of SEEDS.slice(0, 5)) {
        const r = driveAlt(seed, level);
        expect(r.crashed, `seed ${seed} crashed at score ${r.at} taking the other branch`).toBe(false);
        splits += r.splits;
        chasms += r.chasms;
      }
      // The test only means something if there are routes (and, on the ground, chasms) to fly.
      expect(splits).toBeGreaterThan(0);
      if (level !== 13 && level !== 15) expect(chasms).toBeGreaterThan(0); // the asteroid belt has no floor to fall from
    });
  }
});

// The ice field and volcanic plain, deeper in: ice lakes to slide across, lava
// lakes beside the way and lava bombs falling either side of it.
describe('ice and fire', () => {
  for (const level of [11, 12, 20, 21]) {
    it(`level ${level} is survivable for every seed, with its hazards`, () => {
      let hazards = 0;
      for (const seed of SEEDS) {
        const r = drive(seed, level);
        expect(r.crashed, `seed ${seed} crashed at score ${r.at}`).toBe(false);
        hazards += r.hazards;
      }
      expect(hazards).toBeGreaterThan(0);
    });
  }
});

// The practice run (onboarding) can't be failed, but its course should still be
// fair to fly: the same check as everything else.
describe('the practice run', () => {
  it('is survivable on the safe lane', () => {
    const r = drive(PRACTICE_SEED, 1);
    expect(r.crashed, `crashed at score ${r.at}`).toBe(false);
  });
});

// Open ground has no edges, so a ship can be anywhere when a canyon starts.
// The week of 5 Oct 2026's ranked run swings its lane ~66 units out just before
// the canyon: a ship that stayed in the middle came in wide of the mouth, flew
// on outside the walls over nothing and fell at the first chasm. It must be
// brought inside, then get through on the lane like anyone else.
describe('wide of the canyon mouth', () => {
  it('a ship far off the lane is brought inside the walls', () => {
    const world = new World(new Scene(), new LivePalette());
    const hooked = world as unknown as Hooked & { theme: string };
    const lanes: [number, number][] = [];
    const row = hooked.row.bind(world);
    hooked.row = (d: number) => {
      row(d);
      lanes.push([d, hooked.lane]);
      if (lanes.length > 600) lanes.shift();
    };
    world.reset(CONFIG.field.startClearance, true, 0, weeklyRun('2026-10-05').seed);
    const runStart = world.distance;
    const laneAt = (d: number): number => {
      let best = hooked.shipX;
      let gap = Infinity;
      for (const [rd, x] of lanes) {
        const g = Math.abs(rd - d);
        if (g < gap) {
          gap = g;
          best = x;
        }
      }
      return best;
    };
    let eased = 0;
    let farOff = 0;
    for (let t = 0; t < 200; t += DT) {
      const score = (world.distance - runStart) * CONFIG.score.pointsPerUnit;
      if (score > 5000) break;
      // Hands off (straight down the middle) until well into the canyon, then follow the lane.
      const steering = score > 3150;
      if (!steering) farOff = Math.max(farOff, Math.abs(laneAt(world.distance) - hooked.shipX));
      const speed = speedAt(score);
      const steer = steering ? Math.max(-1, Math.min(1, (laneAt(world.distance + 3) - hooked.shipX) * 1.5)) : 0;
      eased += (steer - eased) * (1 - Math.exp(-CONFIG.steering.response * DT));
      const prev = world.distance;
      world.advance(DT, speed, eased * lateralSpeedAt(speed));
      expect(world.overPit(), `fell at score ${Math.round(score)}`).toBe(false);
      if (steering) expect(world.hitTest(prev), `hit something at score ${Math.round(score)}`).toBe(false);
    }
    expect(farOff).toBeGreaterThan(CONFIG.themes.canyon.mouthHalfWidth); // it really did come in wide
  });

  // A player's report (1.0.16): off the safe lane at the canyon's mouth, the walls
  // closed in faster than the ship could steer away and there was no way through.
  it('a ship steering hard into the closing walls is herded in, never crushed', () => {
    for (const side of [-1, 1]) {
      const world = new World(new Scene(), new LivePalette());
      const hooked = world as unknown as Hooked & {
        theme: string;
        themeStart: number;
        lastDx: number;
        solids: { hitTest(p: number, d: number, dx: number, walls: boolean): boolean }[];
      };
      const lanes: [number, number][] = [];
      let mouth = Infinity;
      const row = hooked.row.bind(world);
      hooked.row = (d: number) => {
        row(d);
        lanes.push([d, hooked.lane]);
        if (lanes.length > 600) lanes.shift();
        if (mouth === Infinity && hooked.theme === 'canyon') mouth = hooked.themeStart;
      };
      world.reset(CONFIG.field.startClearance, true, 0, weeklyRun('2026-10-05').seed);
      const runStart = world.distance;
      const laneAt = (d: number): number => lanes.reduce((b, [rd, x]) => (Math.abs(rd - d) < Math.abs(b[0] - d) ? [rd, x] : b), [Infinity, 0])[1];
      let eased = 0;
      let pushed = 0;
      for (let t = 0; t < 200; t += DT) {
        const score = (world.distance - runStart) * CONFIG.score.pointsPerUnit;
        const into = world.distance - mouth;
        if (into > CONFIG.themes.canyon.mouth + 20) break;
        const speed = speedAt(score);
        // On the lane until the mouth, then hard towards one wall all the way through it.
        const steer = into > -10 ? side : Math.max(-1, Math.min(1, (laneAt(world.distance + 3) - hooked.shipX) * 1.5));
        eased += (steer - eased) * (1 - Math.exp(-CONFIG.steering.response * DT));
        const prev = world.distance;
        const before = hooked.shipX;
        world.advance(DT, speed, eased * lateralSpeedAt(speed));
        if (into > 0) pushed = Math.max(pushed, Math.abs(hooked.shipX - before - eased * lateralSpeedAt(speed) * DT));
        const wallHit = world.hitTest(prev) && !hooked.solids.some((f) => f.hitTest(prev, world.distance, hooked.lastDx, false));
        expect(wallHit, `crushed by the ${side < 0 ? 'left' : 'right'} wall ${Math.round(into)} into the mouth`).toBe(false);
      }
      expect(mouth).toBeLessThan(Infinity); // it reached a canyon
      expect(pushed).toBeGreaterThan(0); // and the walls really did close on it
    }
  });
});

// Risk lanes (1.0.9): a narrow side path off the lane on open ground. The
// safe-lane pilot above flies past every one (the lane is never blocked); this
// one takes each risk lane, so its own way through is fair too, and collects
// its pickups.
describe('risk lanes', () => {
  for (const level of [1, 2, 28, 29]) {
    it(`taking every risk lane at level ${level} is survivable for every seed`, () => {
      let risks = 0;
      let pickups = 0;
      for (const seed of SEEDS.slice(0, 5)) {
        const r = driveAlt(seed, level);
        expect(r.crashed, `seed ${seed} crashed at score ${r.at} taking a risk lane`).toBe(false);
        risks += r.risks;
        pickups += r.pickups;
      }
      expect(risks).toBeGreaterThan(0); // they really happen
      expect(pickups).toBeGreaterThan(risks); // and pay out
    });
  }

  it('bring no pickups of their own in the practice run (it places its own; the course is the same)', () => {
    const world = new World(new Scene(), new LivePalette());
    world.scripted = true;
    world.reset(CONFIG.field.startClearance, true, 0, 42);
    for (let t = 0; t < 40; t += DT) {
      world.advance(DT, 45, 0);
      expect(world.pickupAhead(-5, CONFIG.field.spawnDepth)).toBe(false);
    }
    expect(world.riskLanes).toBeGreaterThan(0);
  });

  it('are the same for a seed however the run goes', () => {
    const lay = (): number[] => {
      const world = new World(new Scene(), new LivePalette());
      const hooked = world as unknown as { row(d: number): void; altNow: number | null };
      const out: number[] = [];
      const row = hooked.row.bind(world);
      hooked.row = (d: number) => {
        row(d);
        if (hooked.altNow !== null) out.push(Math.round(hooked.altNow * 100));
      };
      world.reset(CONFIG.field.startClearance, true, 0, 2024);
      for (let t = 0; t < 40; t += DT) world.advance(DT, 45, 0);
      return out;
    };
    const a = lay();
    expect(a.length).toBeGreaterThan(0);
    expect(lay()).toEqual(a);
  });
});

// Gate runs (1.0.9, endless): tight gaps on the lane in the middle level of each
// outdoor area. The safe-lane pilot must get through every one.
describe('gate runs', () => {
  for (const level of [2, 5, 11, 14, 20, 23]) {
    it(`the gate run at level ${level} is survivable for every seed`, () => {
      let gates = 0;
      for (const seed of SEEDS) {
        const r = drive(seed, level, true, null, SECONDS, true);
        expect(r.crashed, `seed ${seed} crashed at score ${r.at} in a gate run`).toBe(false);
        gates += r.gates;
      }
      expect(gates).toBeGreaterThan(SEEDS.length * 2); // they really stand
    });
  }

  it('only stand when the world is told to (endless), so other modes keep their courses', () => {
    expect(drive(7, 2).gates).toBe(0);
  });
});

// Mesas stand on the horizon of open ground. Players took them for distant
// mountains and flew into them ("please solve mountain crash problem"): they're
// scenery now, never solid, and further out.
describe('mesas', () => {
  it('are scenery far off the lane, never something to crash into', () => {
    const world = new World(new Scene(), new LivePalette());
    const parts = world as unknown as { mesas: { spawn: (...a: unknown[]) => void }; lane: number; shipX: number };
    const placed: { solid: boolean; off: number }[] = [];
    const spawn = parts.mesas.spawn.bind(parts.mesas);
    parts.mesas.spawn = (...a: unknown[]) => {
      const x = (a[0] as number) + parts.shipX;
      const w = CONFIG.field.halfWidth;
      let off = Math.abs(x - parts.lane) % (2 * w);
      if (off > w) off = 2 * w - off;
      placed.push({ solid: a[7] as boolean, off });
      spawn(...a);
    };
    world.reset(CONFIG.field.startClearance, true, 0, 42);
    for (let t = 0; t < 30; t += 1 / 30) world.advance(1 / 30, 45, 0);
    expect(placed.length).toBeGreaterThan(3);
    for (const m of placed) {
      expect(m.solid).toBe(false);
      expect(m.off).toBeGreaterThan(40);
    }
  });
});
