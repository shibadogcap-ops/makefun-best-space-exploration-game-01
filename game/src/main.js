// STARLIGHT DRIFT — game core.
// State machine (TITLE → FLIGHT ⇄ STARMAP / DOCK → PAUSED → GAMEOVER /
// VICTORY), fixed-timestep loop, scan/dock/jump logic, hazards, economy,
// screenshot-shot staging, and all input/render/audio wiring.
//
// This module is import-safe under Node: the DOM bootstrap only runs when
// window/document exist, so the pure logic (createGame/stepGame/resetRun) can
// be exercised headlessly.

import { CANVAS, FUEL, SCAN, UPGRADES, PROGRESSION, CAMERA } from './config.js';
import { buildGalaxy, getSystem } from './world.js';
import * as P from './physics.js';
import { Input } from './input.js';
import { Audio } from './audio.js';
import { drawFlightScene } from './render.js';
import * as HUD from './hud.js';
import { stageShot, SHOT_NAMES } from './shots.js';

const W = CANVAS.width;
const H = CANVAS.height;
const DT = 1 / 60;

// ---------------------------------------------------------------------------
// game state
// ---------------------------------------------------------------------------

export function createGame(seed = 20261204) {
  const galaxy = buildGalaxy(seed);
  const state = {
    mode: 'TITLE',
    prevMode: 'FLIGHT',
    galaxy,
    seed,
    time: 0,
    frame: 0,
    ship: {
      x: 0, y: 0, vx: 0, vy: 0,
      heading: -Math.PI / 2,
      bank: 0,
      fuel: FUEL.start,
      hull: 100,
      shields: 50,
      fireCd: 0,
      hitCd: 0,
      rockCd: 0,
      mercy: 0,
      lastHurt: -99,
      thrusting: false,
      autopilot: null,
      inRadiation: false,
      upgrades: { fuelTank: 0, scanner: 0, shields: 0, engine: 0, cargo: 0 },
    },
    credits: 80,
    discoveries: [],
    unlockOverride: 0,
    currentSystem: null,
    visited: new Set(),
    cam: { x: 0, y: 0 },
    bolts: [],
    enemyBolts: [],
    particles: [],
    scanFx: [],
    scanning: null,
    scanLatch: false,
    banner: null,
    message: null,
    warp: null,
    starmapSel: 'solara',
    stats: { kills: 0 },
    gameOverReason: '',
    shot: null,
    frozen: false,
    logScroll: 0,
    events: [],
  };
  P.arriveAtSystem(state, galaxy.byId.solara);
  return state;
}

export function resetRun(state) {
  const fresh = createGame(state.seed);
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, fresh);
}

// ---------------------------------------------------------------------------
// small helpers
// ---------------------------------------------------------------------------

function setMessage(state, text, ttl = 4) {
  state.message = { text, t: 0, ttl };
}

function worldFromScreen(state, sx, sy) {
  return {
    x: sx - W / 2 + state.cam.x,
    y: sy - H / 2 + state.cam.y,
  };
}

function checkVictory(state) {
  if (state.artifactFound && state.visited.size >= PROGRESSION.systemsToVisit &&
      (state.mode === 'FLIGHT' || state.mode === 'DOCK')) {
    state.mode = 'VICTORY';
    state.banner = {
      text: 'THE GATE REMEMBERS',
      sub: 'Artifact recovered — all systems charted',
      t: 0,
      dur: 3600,
    };
    state.events.push({ type: 'victory' });
  }
}

// ---------------------------------------------------------------------------
// per-mode updates
// ---------------------------------------------------------------------------

function stepFlight(state, dt, input) {
  const ship = state.ship;

  // mouse click: UI action if a region was hit, else autopilot waypoint
  const click = input.consumeClick();
  if (click) {
    const action = HUD.hitTest(click.x, click.y);
    if (action) {
      dispatchAction(state, action);
    } else if (!state.warp) {
      const w = worldFromScreen(state, click.x, click.y);
      ship.autopilot = w;
      P.spawnParticles(state, w.x, w.y, { count: 6, color: '#7affd4', speed: 30, life: 0.5, size: 2 });
    }
  }

  const wheel = input.consumeWheel();
  if (wheel) {
    state.logScroll = Math.max(0, (state.logScroll || 0) + (wheel > 0 ? 1 : -1));
    const maxScroll = Math.max(0, state.discoveries.length - 8);
    state.logScroll = Math.min(state.logScroll, maxScroll);
  }

  // keys
  if (input.justPressed('Escape')) {
    state.prevMode = 'FLIGHT';
    state.mode = 'PAUSED';
    return;
  }
  if (input.justPressed('KeyM')) {
    state.mode = 'STARMAP';
    state.starmapSel = state.currentSystem.id;
    return;
  }
  if (input.justPressed('KeyE')) {
    const st = state.currentSystem.station;
    if (st && Math.hypot(ship.x - st.x, ship.y - st.y) <= st.dockRange && !state.warp) {
      state.mode = 'DOCK';
      return;
    }
    if (state.scanning) state.scanning = null; // E again cancels the channel
  }
  if (input.justPressed('Space')) {
    // aim at the mouse cursor in world space; fall back to heading
    const w = worldFromScreen(state, input.mouseX(), input.mouseY());
    P.fireBolt(state, w.x, w.y);
  }

  // ship physics
  P.stepShip(state, dt, input);

  // warp travel
  const arrived = P.updateWarp(state, dt);
  if (arrived) {
    setMessage(state, `Arrived — ${arrived.name}`);
    state.events.push({ type: 'arrive', system: arrived });
    checkVictory(state);
  }

  // scan channel (hold E near a scannable body)
  updateScanning(state, dt, input);

  // drones, bolts, particles
  if (state.mode === 'FLIGHT') {
    P.updateDrones(state, dt);
    P.updateBolts(state, dt);
  }

  // engine exhaust particles
  if (ship.thrusting && !state.warp && state.mode === 'FLIGHT') {
    const hx = Math.cos(ship.heading);
    const hy = Math.sin(ship.heading);
    if (Math.random() < 0.8) {
      P.spawnParticles(state,
        ship.x - hx * 14, ship.y - hy * 14,
        { count: 1, color: Math.random() < 0.5 ? '#57e6ff' : '#ffb35c', speed: 46, life: 0.45, size: 2.6, vx: -hx * 70, vy: -hy * 70 });
    }
  }

  // banking tilt for the sprite
  const targetBank = Math.max(-1, Math.min(1, (ship.vx * Math.cos(ship.heading || 0) * -1 + ship.vy * Math.sin(ship.heading || 0) * -1) / 300));
  ship.bank += (targetBank - ship.bank) * Math.min(1, dt * 8);

  // camera follow
  const k = Math.min(1, CAMERA.lerp * dt * 60);
  state.cam.x += (ship.x - state.cam.x) * k;
  state.cam.y += (ship.y - state.cam.y) * k;

  checkVictory(state);
}

function updateScanning(state, dt, input) {
  const ship = state.ship;
  const wantScan = (input.held('KeyE') || state.scanLatch) &&
    state.mode === 'FLIGHT' && !state.warp;
  if (!wantScan) {
    if (state.scanning) state.scanning = null;
    return;
  }
  // inside dock range E belongs to the dock prompt — don't scan
  const st = state.currentSystem.station;
  if (st && Math.hypot(ship.x - st.x, ship.y - st.y) <= st.dockRange) {
    state.scanning = null;
    return;
  }

  if (!state.scanning) {
    const target = P.nearestScannable(state);
    if (target) {
      state.scanning = { body: target, t: 0 };
      state.events.push({ type: 'scanStart' });
    }
    return;
  }

  const sc = state.scanning;
  const target = sc.body;
  if (target.scanned) {
    state.scanning = null;
    return;
  }
  const bp = P.bodyPosition(target, state.time);
  const d = Math.hypot(ship.x - bp.x, ship.y - bp.y);
  const range = P.scanRange(state) * 1.25; // small grace while locked on
  if (d > range) {
    state.scanning = null;
    return;
  }
  sc.t += dt;
  if (sc.t >= SCAN.scanTimeSec) {
    const entry = P.recordDiscovery(state, target);
    state.scanFx.push({ x: bp.x, y: bp.y, t: 0, dur: 1.5 });
    state.banner = {
      text: `DISCOVERY: ${target.name.toUpperCase()}`,
      sub: `${target.kind} · +${entry ? entry.credits : 0} credits logged`,
      t: 0,
      dur: 5,
    };
    state.scanning = null;
    state.scanLatch = false;
    checkVictory(state);
  }
  // a latched (clicked) scan releases once the channel ends or drops
  if (!state.scanning && !input.held('KeyE')) state.scanLatch = false;
}

function stepStarmap(state, dt, input) {
  const click = input.consumeClick();
  if (click) {
    const action = HUD.hitTest(click.x, click.y);
    if (action) dispatchAction(state, action);
  }
  input.consumeWheel();

  if (input.justPressed('Escape') || input.justPressed('KeyM')) {
    state.mode = 'FLIGHT';
    return;
  }
  // keyboard navigation between system nodes
  let dx = 0;
  let dy = 0;
  if (input.justPressed('ArrowLeft')) dx = -1;
  if (input.justPressed('ArrowRight')) dx = 1;
  if (input.justPressed('ArrowUp')) dy = -1;
  if (input.justPressed('ArrowDown')) dy = 1;
  if (dx || dy) moveStarmapSelection(state, dx, dy);
  if (input.justPressed('Enter')) doJump(state, state.starmapSel);
}

function moveStarmapSelection(state, dx, dy) {
  const cur = state.currentSystem;
  let best = null;
  let bestScore = -Infinity;
  for (const sys of state.galaxy.systems) {
    if (sys.id === cur.id) continue;
    const vx = sys.mapX - cur.mapX;
    const vy = sys.mapY - cur.mapY;
    const proj = vx * dx + vy * dy;
    if (proj <= 0) continue;
    const len = Math.hypot(vx, vy) || 1;
    const score = proj / len - len * 0.0004; // prefer nearer in that direction
    if (score > bestScore) {
      bestScore = score;
      best = sys;
    }
  }
  if (best) state.starmapSel = best.id;
}

function doJump(state, targetId) {
  const target = getSystem(state.galaxy, targetId);
  if (!target) return;
  const res = P.startJump(state, target);
  if (res.ok) {
    state.mode = 'FLIGHT';
    state.starmapSel = target.id;
    setMessage(state, `Jump course plotted — ${target.name}`);
  } else {
    setMessage(state, res.reason || 'Cannot jump.');
  }
}

function stepDock(state, dt, input) {
  const click = input.consumeClick();
  if (click) {
    const action = HUD.hitTest(click.x, click.y);
    if (action) dispatchAction(state, action);
  }
  if (input.justPressed('Escape') || input.justPressed('KeyE')) {
    state.mode = 'FLIGHT';
    checkVictory(state);
    return;
  }
}

function stepPaused(state, dt, input) {
  const click = input.consumeClick();
  if (click) {
    const action = HUD.hitTest(click.x, click.y);
    if (action === 'resume' || action === 'restart') dispatchAction(state, action);
  }
  if (input.justPressed('Escape')) {
    state.mode = state.prevMode || 'FLIGHT';
  }
}

function stepEndScreen(state, dt, input) {
  const click = input.consumeClick();
  if (click) {
    const action = HUD.hitTest(click.x, click.y);
    if (action === 'restart') {
      resetRun(state);
      state.mode = 'TITLE';
      return;
    }
  }
  if (input.justPressed('Enter')) {
    resetRun(state);
    state.mode = 'TITLE';
  }
}

// ---------------------------------------------------------------------------
// UI actions (from hud.hitTest)
// ---------------------------------------------------------------------------

function dispatchAction(state, action) {
  if (!action) return;
  if (action === 'start') {
    state.mode = 'FLIGHT';
    return;
  }
  if (action === 'resume') {
    state.mode = state.prevMode || 'FLIGHT';
    return;
  }
  if (action === 'restart') {
    resetRun(state);
    state.mode = 'TITLE';
    return;
  }
  if (action === 'leave') {
    state.mode = 'FLIGHT';
    return;
  }
  if (action === 'scan') {
    state.scanLatch = true;
    return;
  }
  if (action === 'refuel') {
    doRefuel(state);
    return;
  }
  if (action.startsWith('upgrade:')) {
    doUpgrade(state, action.slice('upgrade:'.length));
    return;
  }
  if (action.startsWith('sys:')) {
    state.starmapSel = action.slice(4);
    return;
  }
  if (action.startsWith('jump:')) {
    doJump(state, action.slice(5));
  }
}

function doRefuel(state) {
  const ship = state.ship;
  const mf = P.maxFuel(state);
  const missing = Math.max(0, mf - ship.fuel);
  const cost = Math.ceil(missing * FUEL.refuelCostPerUnit);
  if (missing <= 0.5) {
    setMessage(state, 'Tank already full.');
    return;
  }
  if (state.credits < cost) {
    setMessage(state, `Need ${cost} credits to refuel.`);
    return;
  }
  state.credits -= cost;
  ship.fuel = mf;
  state.events.push({ type: 'refuel' });
  setMessage(state, `Refuelled — ${cost} credits.`);
}

function doUpgrade(state, key) {
  const def = UPGRADES[key];
  const ship = state.ship;
  if (!def) return;
  const lvl = ship.upgrades[key] || 0;
  if (lvl >= def.maxLevel) {
    setMessage(state, `${def.name} already at max level.`);
    return;
  }
  const price = Math.round(def.basePrice * Math.pow(1 + def.priceStep, lvl));
  if (state.credits < price) {
    setMessage(state, `Need ${price} credits for ${def.name}.`);
    return;
  }
  state.credits -= price;
  ship.upgrades[key] = lvl + 1;
  if (key === 'shields') {
    ship.shields = Math.min(P.maxShields(state), ship.shields + 25);
    ship.maxShields = P.maxShields(state);
  }
  if (key === 'fuelTank') {
    ship.maxFuel = P.maxFuel(state);
  }
  state.events.push({ type: 'upgrade', key });
  setMessage(state, `${def.name} upgraded to Lv ${lvl + 1}.`);
}

// ---------------------------------------------------------------------------
// events → audio / messages
// ---------------------------------------------------------------------------

function drainEvents(state) {
  for (const ev of state.events) {
    switch (ev.type) {
      case 'laser': Audio.laserZap(); break;
      case 'scanStart': Audio.scanPing(); break;
      case 'discovery': Audio.discoveryChime(); break;
      case 'jump': Audio.jumpWhoosh(); break;
      case 'playerHit': Audio.alarm(); break;
      case 'gameOver': Audio.alarm(); break;
      case 'victory': Audio.discoveryChime(); break;
      case 'droneDown': Audio.explosion(); Audio.coinBlip(); break;
      case 'refuel': Audio.coinBlip(); break;
      case 'upgrade': Audio.coinBlip(); break;
      case 'arrive': Audio.scanPing(); break;
      case 'fuelEmpty': setMessage(state, 'Fuel depleted — drift only. Dock to refuel.'); break;
      default: break;
    }
  }
  state.events.length = 0;
}

// ---------------------------------------------------------------------------
// cosmetics (run even when frozen, for screenshot staging)
// ---------------------------------------------------------------------------

function updateCosmetics(state, dt) {
  P.updateParticles(state, dt);
  for (const fx of state.scanFx) fx.t += dt;
  state.scanFx = state.scanFx.filter((fx) => fx.t < fx.dur);
  if (state.banner) {
    state.banner.t += dt;
    if (state.banner.t > state.banner.dur) state.banner = null;
  }
  if (state.message) {
    state.message.t += dt;
    if (state.message.t > state.message.ttl) state.message = null;
  }
}

// ---------------------------------------------------------------------------
// main step
// ---------------------------------------------------------------------------

export function stepGame(state, dt, input = Input) {
  // frozen shot staging: only cosmetics advance (time itself stays put so the
  // tableau is pixel-stable)
  if (state.frozen) {
    updateCosmetics(state, dt);
    drainEvents(state);
    return;
  }

  state.time += dt;
  state.frame += 1;

  if (input.justPressed('KeyN')) {
    const m = Audio.toggleMute();
    setMessage(state, m ? 'Audio muted.' : 'Audio on.');
  }

  switch (state.mode) {
    case 'TITLE': {
      const click = input.consumeClick();
      const action = click ? HUD.hitTest(click.x, click.y) : null;
      if (input.justPressed('Enter') || action === 'start' || click) {
        state.mode = 'FLIGHT';
      }
      break;
    }
    case 'FLIGHT': stepFlight(state, dt, input); break;
    case 'STARMAP': stepStarmap(state, dt, input); break;
    case 'DOCK': stepDock(state, dt, input); break;
    case 'PAUSED': stepPaused(state, dt, input); break;
    case 'GAMEOVER':
    case 'VICTORY': stepEndScreen(state, dt, input); break;
    default: break;
  }

  // engine hum follows thrust state
  Audio.thrustHum(state.mode === 'FLIGHT' && !!state.ship.thrusting && !state.warp);

  updateCosmetics(state, dt);
  drainEvents(state);
}

// ---------------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------------

function renderFrame(ctx, state) {
  HUD.resetRegions();
  switch (state.mode) {
    case 'TITLE':
      HUD.drawTitle(ctx, state);
      break;
    case 'STARMAP':
      HUD.drawStarmap(ctx, state);
      break;
    case 'DOCK':
      drawFlightScene(ctx, state);
      HUD.drawFlightHud(ctx, state);
      HUD.drawDock(ctx, state);
      break;
    case 'PAUSED':
      drawFlightScene(ctx, state);
      HUD.drawFlightHud(ctx, state);
      HUD.drawPause(ctx, state);
      break;
    case 'GAMEOVER':
      drawFlightScene(ctx, state);
      HUD.drawGameOver(ctx, state);
      break;
    case 'VICTORY':
      drawFlightScene(ctx, state);
      HUD.drawVictory(ctx, state);
      break;
    case 'FLIGHT':
    default:
      drawFlightScene(ctx, state);
      HUD.drawFlightHud(ctx, state);
      break;
  }
}

// ---------------------------------------------------------------------------
// DOM bootstrap (browser only)
// ---------------------------------------------------------------------------

function boot() {
  const canvas = document.getElementById('game');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  Input.init(canvas);

  const params = new URLSearchParams(window.location.search);
  const shot = params.get('shot');
  const seedParam = parseInt(params.get('seed') || '', 10);
  const seed = Number.isFinite(seedParam) && seedParam > 0 ? seedParam : 20261204;

  const state = createGame(seed);
  if (shot) {
    if (!SHOT_NAMES.includes(shot)) {
      console.warn(`STARLIGHT DRIFT: unknown shot "${shot}"`);
    } else {
      stageShot(state, shot);
    }
  }

  let last = performance.now();
  let acc = 0;

  function frame(now) {
    let dt = (now - last) / 1000;
    last = now;
    if (dt > 0.1) dt = 0.1;
    if (dt < 0) dt = 0;
    acc += dt;
    let steps = 0;
    while (acc >= DT && steps < 8) {
      stepGame(state, DT, Input);
      Input.endFrame();
      acc -= DT;
      steps += 1;
    }
    if (steps === 8) acc = 0; // don't spiral after a long stall

    renderFrame(ctx, state);
    if (state.shot) window.__shotReady = true;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  boot();
}
