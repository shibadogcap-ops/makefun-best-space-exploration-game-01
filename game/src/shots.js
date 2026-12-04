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

  const t = state.time;
  const meridian = bodyByName(sys, 'Meridian');
  const mp = bodyPosition(meridian, t);

  // discoveries: 3 log entries
  for (const name of ['Meridian', 'The Quiet Ring', 'Solara Dock']) {
    const b = bodyByName(sys, name);
    if (b) recordDiscovery(state, b);
  }
  state.credits = 1240; // recordDiscovery added salvage — pin the HUD number

  // Composition for 1280x800 (discovery log owns x>=~988, minimap bottom-left):
  //  - Meridian, the ringed planet, large in the upper-left at screen ~(320,190)
  //  - ship mid-frame at centre with a visible thrust flame
  //  - Solara Dock station lower-right but fully left of the log panel
  //  - Caldera as a smaller second planet upper-right
  //  - a dense asteroid cluster and a nebula wash behind the planet
  const camX = mp.x + 320; // world->screen: sx = wx - cam + 640
  const camY = mp.y + 210; //                     sy = wy - cam + 400
  const toWorld = (sx, sy) => ({ x: camX + sx - 640, y: camY + sy - 400 });

  setShip(state, camX, camY, 65, 45);
  state.ship.thrusting = true;
  state.ship.autopilot = { x: camX + 240, y: camY + 120 }; // waypoint marker lower-right

  // restage set dressing (frozen shot — safe to move bodies/station)
  const stPos = toWorld(840, 590);
  sys.station.x = stPos.x;
  sys.station.y = stPos.y;

  const caldera = bodyByName(sys, 'Caldera');
  if (caldera) {
    const cp = toWorld(930, 185);
    caldera.x = cp.x;
    caldera.y = cp.y;
    caldera.orbit = 0;
  }

  // the 'Solara Dock' site body duplicates the station — park it offscreen
  const site = bodyByName(sys, 'Solara Dock');
  if (site) {
    site.x = 2600;
    site.y = 2400;
    site.orbit = 0;
  }

  // dense asteroid cluster scattered through the left/centre/bottom frame
  const field = sys.hazards.find((h) => h.kind === 'asteroid');
  if (field) {
    const spots = [
      [170, 330], [130, 470], [255, 585], [400, 655], [545, 665],
      [700, 645], [865, 470], [925, 320], [665, 250], [485, 330],
      [785, 330], [300, 470], [610, 545], [870, 700], [950, 540],
    ];
    for (const [sx, sy] of spots) {
      const jx = sx + rng.range(-30, 30);
      const jy = sy + rng.range(-30, 30);
      const w = toWorld(jx, jy);
      field.rocks.push({
        x: w.x,
        y: w.y,
        radius: rng.range(9, 24),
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

  const p = bodyPosition(derelict, state.time);

  // park Ashfall so its limb enters frame at the left edge (planet edge)
  const shipX = p.x + 64;
  const shipY = p.y - 56;
  const ashfall = bodyByName(sys, 'Ashfall');
  if (ashfall) {
    ashfall.x = shipX - 580; // screen x = 60
    ashfall.y = shipY - 280; // screen y = 120
    ashfall.orbit = 0;
  }

  setShip(state, shipX, shipY, -18, 12);
  state.ship.thrusting = true;

  // discoveries: the derelict plus the planet now at frame edge
  const entry = recordDiscovery(state, derelict);
  if (ashfall) recordDiscovery(state, ashfall);
  state.credits = 900; // pin the HUD number after salvage credits

  // a few asteroids drifting near the wreck so the frame isn't empty
  const field = sys.hazards.find((h) => h.kind === 'asteroid');
  if (field) {
    const spots = [
      [p.x - 190, p.y - 90],
      [p.x + 210, p.y - 140],
      [p.x - 60, p.y + 170],
    ];
    for (const [rx, ry] of spots) {
      field.rocks.push({
        x: rx + rng.range(-20, 20),
        y: ry + rng.range(-20, 20),
        radius: rng.range(10, 22),
        spin: rng.range(-1.4, 1.4),
        verts: Array.from({ length: 7 }, () => rng.range(0.7, 1.3)),
      });
    }
  }

  // the scan has just completed — expanding rings reaching toward the ship.
  // dur is long so the rings are still mid-expansion whenever the shot fires.
  state.scanFx.push({ x: p.x, y: p.y, t: 48, dur: 60 });
  state.scanFx.push({ x: p.x, y: p.y, t: 20, dur: 60 });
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
