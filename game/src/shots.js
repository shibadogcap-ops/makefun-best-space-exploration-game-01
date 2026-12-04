// STARLIGHT DRIFT — deterministic screenshot staging.
// Reads ?shot=<name>&seed=<n> (parsed by main.js) and forces the game into a
// fixed, photogenic state. Every value is derived from the seeded galaxy/RNG
// so a given shot is identical across runs. main.js sets
// window.__shotReady = true after the first rendered frame.

import { getSystem } from './world.js';
import { bodyPosition, maxFuel, maxShields, recordDiscovery } from './physics.js';
import { makeRng } from './random.js';

export const SHOT_NAMES = ['cover', 'starmap', 'scan', 'dock'];

function solara(state) {
  return getSystem(state.galaxy, 'solara');
}

function bodyByName(sys, name) {
  return sys.bodies.find((b) => b.name === name) || null;
}

function setShip(state, x, y, vx = 0, vy = 0) {
  state.ship.x = x;
  state.ship.y = y;
  state.ship.vx = vx;
  state.ship.vy = vy;
  state.ship.heading = Math.atan2(vy, vx);
  state.cam.x = x;
  state.cam.y = y;
}

function fullVitals(state, { fuelFrac = 1, credits = null, hull = null } = {}) {
  state.ship.fuel = Math.round(maxFuel(state) * fuelFrac * 10) / 10;
  state.ship.hull = hull ?? 100;
  state.ship.shields = maxShields(state);
  state.ship.maxShields = maxShields(state);
  if (credits !== null) state.credits = credits;
}

function freeze(state, name) {
  state.shot = name;
  state.frozen = true; // hold the staged tableau; cosmetics still animate
  state.mode = state.mode || 'FLIGHT';
}

// ---------------------------------------------------------------------------

function stageCover(state, rng) {
  const sys = solara(state);
  state.currentSystem = sys;
  state.visited = new Set(['solara']);
  state.mode = 'FLIGHT';
  fullVitals(state, { fuelFrac: 0.62, credits: 1240, hull: 88 });

  // discoveries: 3 log entries
  for (const name of ['Meridian', 'The Quiet Ring', 'Solara Dock']) {
    const b = bodyByName(sys, name);
    if (b) recordDiscovery(state, b);
  }
  state.credits = 1240; // recordDiscovery added salvage — pin the HUD number

  // ship drifting between the ringed planet and the station, mid-thrust
  setShip(state, -330, -170, 55, -35);
  state.ship.thrusting = true;
  state.ship.autopilot = { x: -620, y: -380 }; // drift line toward Meridian

  // scatter a deterministic asteroid cluster in frame
  const field = sys.hazards.find((h) => h.kind === 'asteroid');
  if (field) {
    for (let i = 0; i < 9; i++) {
      const a = rng.range(0, Math.PI * 2);
      const rr = rng.range(60, 240);
      field.rocks.push({
        x: -560 + Math.cos(a) * rr,
        y: -330 + Math.sin(a) * rr * 0.7,
        radius: rng.range(9, 22),
        spin: rng.range(-1.4, 1.4),
        verts: Array.from({ length: 7 }, () => rng.range(0.7, 1.3)),
      });
    }
  }
  freeze(state, 'cover');
}

function stageStarmap(state) {
  state.mode = 'STARMAP';
  state.currentSystem = solara(state);
  state.visited = new Set(['solara']);
  state.starmapSel = 'solara';
  fullVitals(state, { fuelFrac: 0.55, credits: 640, hull: 96 });
  state.unlockOverride = 16; // hollow reachable, the Gate still locked
  freeze(state, 'starmap');
}

function stageScan(state, rng) {
  const sys = getSystem(state.galaxy, 'kestrel');
  const derelict = sys.bodies.find((b) => b.kind === 'derelict');
  if (derelict) derelict.name = 'Derelict Freighter KESTREL-9';

  state.currentSystem = sys;
  state.visited = new Set(['solara', 'kestrel']);
  state.mode = 'FLIGHT';
  fullVitals(state, { fuelFrac: 0.7, credits: 900, hull: 100 });

  const p = bodyPosition(derelict, 0);
  setShip(state, p.x + 150, p.y - 90, -12, 8);

  // the scan has just completed — ring + banner + log entry
  const entry = recordDiscovery(state, derelict);
  state.scanFx.push({ x: p.x, y: p.y, t: 15, dur: 30 });
  state.banner = {
    text: `DISCOVERY: ${derelict.name.toUpperCase()}`,
    sub: `${derelict.kind} · +${entry ? entry.credits : 0} credits logged`,
    t: 0.2,
    dur: 3600,
  };
  state.scanning = null;
  state.logScroll = 0;
  freeze(state, 'scan');
}

function stageDock(state) {
  const sys = solara(state);
  state.currentSystem = sys;
  state.visited = new Set(['solara']);
  state.mode = 'DOCK';
  const st = sys.station;
  setShip(state, st.x + st.dockRange * 0.55, st.y + 10);
  fullVitals(state, { fuelFrac: 0.55, credits: 1240, hull: 92 });
  state.ship.upgrades = { fuelTank: 1, scanner: 1, shields: 1, engine: 0, cargo: 1 };
  state.ship.shields = maxShields(state);
  state.ship.maxShields = maxShields(state);
  freeze(state, 'dock');
}

// ---------------------------------------------------------------------------

/** Stage `name` into `state`. Returns true if the shot name was recognised. */
export function stageShot(state, name) {
  const rng = makeRng(state.seed * 31 + 7);
  switch (name) {
    case 'cover': stageCover(state, rng); return true;
    case 'starmap': stageStarmap(state); return true;
    case 'scan': stageScan(state, rng); return true;
    case 'dock': stageDock(state); return true;
    default: return false;
  }
}

/** True when running under ?shot= (main uses this for __shotReady). */
export function shotActive(state) {
  return !!state.shot;
}
