// STARLIGHT DRIFT — physics & simulation helpers.
// Newtonian ship movement with mild damping, autopilot waypoint steering,
// fuel burn, collision circles vs asteroids/bodies/station, radiation drain,
// drone AI, projectiles, and jump travel between systems.
// Everything mutates the game `state` object created by main.js and reports
// discrete happenings through state.events (drained once per frame by main).

import {
  SHIP, FUEL, JUMP, SCAN, HULL, HAZARD, CAMERA, COMBAT, ECONOMY, UPGRADES,
} from './config.js';
import { getSystem, isSystemUnlocked, jumpFuelCost, SYSTEM_SPAN } from './world.js';

// ---------------------------------------------------------------------------
// derived stats
// ---------------------------------------------------------------------------

export function maxFuel(state) {
  return FUEL.maxBase + (state.ship.upgrades.fuelTank || 0) * FUEL.tankUpgradeStep;
}

export function maxShields(state) {
  return HULL.shieldBase + (state.ship.upgrades.shields || 0) * 25;
}

export function maxHull(state) {
  return HULL.maxBase;
}

export function scanRange(state) {
  return SCAN.baseRange + (state.ship.upgrades.scanner || 0) * SCAN.rangeUpgradeStep;
}

export function engineMult(state) {
  return 1 + 0.15 * (state.ship.upgrades.engine || 0);
}

export function salvageMult(state) {
  return 1 + 0.15 * (state.ship.upgrades.cargo || 0);
}

export function discoveryCredits(state, kind) {
  const base = {
    planet: ECONOMY.planetCredits,
    site: ECONOMY.siteCredits,
    anomaly: ECONOMY.anomalyCredits,
    derelict: ECONOMY.derelictCredits,
    artifact: ECONOMY.artifactCredits,
  }[kind] || ECONOMY.planetCredits;
  return Math.round(base * salvageMult(state));
}

// ---------------------------------------------------------------------------
// world-space helpers
// ---------------------------------------------------------------------------

/** A body's drawn position: its table offset plus a slow orbital drift. */
export function bodyPosition(body, time) {
  if (!body.orbit) return { x: body.x, y: body.y };
  const a = body.orbitPhase + time * 0.045;
  return {
    x: body.x + Math.cos(a) * body.orbit * 0.4,
    y: body.y + Math.sin(a) * body.orbit * 0.4,
  };
}

function dist2(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function pushEvent(state, ev) {
  state.events.push(ev);
}

// ---------------------------------------------------------------------------
// ship step: thrust, autopilot, integration, fuel, collisions, radiation
// ---------------------------------------------------------------------------

/**
 * Advance the ship by dt seconds.
 * `input` is the Input object (or a stub with held()/axis()).
 */
export function stepShip(state, dt, input) {
  const ship = state.ship;
  const sys = state.currentSystem;

  // --- manual thrust ---
  const ax = input.axis ? input.axis() : { x: 0, y: 0 };
  const thrusting = (ax.x !== 0 || ax.y !== 0) && ship.fuel > 0 && !state.warp;
  if (thrusting) ship.autopilot = null; // manual input cancels autopilot

  let accelX = 0;
  let accelY = 0;
  if (thrusting) {
    const mult = engineMult(state);
    accelX = ax.x * SHIP.thrustAccel * mult;
    accelY = ax.y * SHIP.thrustAccel * mult;
  } else if (ship.autopilot && !state.warp && ship.fuel > 0) {
    // steer toward waypoint with gentle braking near it
    const wp = ship.autopilot;
    const dx = wp.x - ship.x;
    const dy = wp.y - ship.y;
    const d = Math.hypot(dx, dy);
    if (d < 14) {
      ship.autopilot = null;
      pushEvent(state, { type: 'arrive' });
    } else {
      const brake = Math.min(1, d / SHIP.autoBrakeDist);
      const s = SHIP.autoThrustAccel * (0.35 + 0.65 * brake) / d;
      accelX = dx * s;
      accelY = dy * s;
    }
  }

  ship.thrusting = (thrusting || (!!ship.autopilot && ship.fuel > 0 && !state.warp));
  ship.vx += accelX * dt;
  ship.vy += accelY * dt;

  // mild damping + speed cap
  const damp = Math.pow(SHIP.turnDamping, dt * 60);
  ship.vx *= damp;
  ship.vy *= damp;
  const sp = Math.hypot(ship.vx, ship.vy);
  const maxSp = SHIP.maxSpeed * engineMult(state) * 0.6 + SHIP.maxSpeed * 0.4;
  if (sp > maxSp) {
    ship.vx = (ship.vx / sp) * maxSp;
    ship.vy = (ship.vy / sp) * maxSp;
  }

  ship.x += ship.vx * dt;
  ship.y += ship.vy * dt;

  // soft world bounds
  const lim = SYSTEM_SPAN - 80;
  if (Math.abs(ship.x) > lim || Math.abs(ship.y) > lim) {
    ship.x = Math.max(-lim, Math.min(lim, ship.x));
    ship.y = Math.max(-lim, Math.min(lim, ship.y));
    ship.vx *= -0.4;
    ship.vy *= -0.4;
  }

  // heading for rendering (velocity direction, else last heading)
  if (sp > 12) ship.heading = Math.atan2(ship.vy, ship.vx);

  // --- fuel: thrust burn + life support ---
  const drain = (ship.thrusting ? FUEL.thrustDrainPerSec : 0) + FUEL.idleDrainPerSec;
  const wasFuelEmpty = ship.fuel <= 0;
  ship.fuel = Math.max(0, ship.fuel - drain * dt);
  if (ship.fuel <= 0 && !wasFuelEmpty) pushEvent(state, { type: 'fuelEmpty' });

  // --- shield regen after calm ---
  const maxSh = maxShields(state);
  ship.maxShields = maxSh;
  if (state.time - ship.lastHurt > HULL.shieldRegenDelaySec && ship.shields < maxSh) {
    ship.shields = Math.min(maxSh, ship.shields + HULL.shieldRegenPerSec * dt);
  }

  // --- collisions: solid bodies ---
  ship.hitCd = Math.max(0, ship.hitCd - dt);
  ship.rockCd = Math.max(0, ship.rockCd - dt);
  ship.mercy = Math.max(0, ship.mercy - dt);
  ship.fireCd = Math.max(0, ship.fireCd - dt);

  const collide = (cx, cy, cr, damage, canDamage) => {
    const rr = cr + SHIP.radius;
    const d2 = dist2(ship.x, ship.y, cx, cy);
    if (d2 >= rr * rr || d2 === 0) return;
    const d = Math.sqrt(d2);
    const nx = (ship.x - cx) / d;
    const ny = (ship.y - cy) / d;
    // push out
    ship.x = cx + nx * rr;
    ship.y = cy + ny * rr;
    // reflect velocity along the normal
    const vn = ship.vx * nx + ship.vy * ny;
    if (vn < 0) {
      ship.vx -= 1.7 * vn * nx;
      ship.vy -= 1.7 * vn * ny;
      ship.vx *= 0.72;
      ship.vy *= 0.72;
    }
    if (canDamage && ship.rockCd <= 0) {
      ship.rockCd = HAZARD.asteroidHitCooldownSec;
      damagePlayer(state, damage, 'collision');
      pushEvent(state, { type: 'scrape', x: ship.x, y: ship.y });
    }
  };

  if (!state.warp) {
    for (const body of sys.bodies) {
      if (body.kind === 'anomaly' || body.kind === 'site') continue; // non-solid
      const p = bodyPosition(body, state.time);
      collide(p.x, p.y, body.radius, HAZARD.asteroidDamage, true);
    }
    if (sys.station) {
      collide(sys.station.x, sys.station.y, sys.station.radius, 0, false);
    }
    for (const hz of sys.hazards) {
      if (hz.kind !== 'asteroid') continue;
      for (const rock of hz.rocks) {
        collide(rock.x, rock.y, rock.radius, HAZARD.asteroidDamage, true);
      }
    }
  }

  // --- radiation zones ---
  ship.inRadiation = false;
  if (!state.warp) {
    for (const hz of sys.hazards) {
      if (hz.kind !== 'radiation') continue;
      if (dist2(ship.x, ship.y, hz.x, hz.y) < hz.radius * hz.radius) {
        ship.inRadiation = true;
        break;
      }
    }
  }
  if (ship.inRadiation) {
    const drain = HAZARD.radiationShieldDrainPerSec * dt;
    if (ship.shields > 0) {
      const absorbed = Math.min(ship.shields, drain);
      ship.shields -= absorbed;
      ship.hull = Math.max(0, ship.hull - (drain - absorbed) * (HAZARD.radiationHullFloor ? 1 : 0));
      ship.lastHurt = state.time;
    } else {
      ship.hull = Math.max(0, ship.hull - drain);
      ship.lastHurt = state.time;
    }
    if (ship.hull <= 0) gameOver(state, 'The radiation finished what the dark started.');
  }
}

// ---------------------------------------------------------------------------
// damage
// ---------------------------------------------------------------------------

/** Apply damage to shields first, then hull. */
export function damagePlayer(state, amount, source = 'hit') {
  const ship = state.ship;
  if (state.mode !== 'FLIGHT' || state.warp) return;
  if (amount <= 0) return;
  if (ship.shields > 0) {
    const absorbed = Math.min(ship.shields, amount);
    ship.shields -= absorbed;
    amount -= absorbed;
  }
  if (amount > 0) {
    ship.hull = Math.max(0, ship.hull - amount);
    pushEvent(state, { type: 'playerHit', amount, source });
  }
  ship.lastHurt = state.time;
  if (ship.hull <= 0) {
    gameOver(state, source === 'drone' ? 'Your hull gave out under drone fire.' : 'Your hull gave out in the dark.');
  }
}

export function gameOver(state, reason) {
  if (state.mode === 'GAMEOVER' || state.mode === 'VICTORY') return;
  state.mode = 'GAMEOVER';
  state.gameOverReason = reason || 'Hull integrity zero.';
  pushEvent(state, { type: 'gameOver' });
}

// ---------------------------------------------------------------------------
// projectiles
// ---------------------------------------------------------------------------

export function fireBolt(state, targetX, targetY) {
  const ship = state.ship;
  if (ship.fireCd > 0 || state.warp) return false;
  ship.fireCd = COMBAT.fireCooldownSec;
  const dx = targetX - ship.x;
  const dy = targetY - ship.y;
  const d = Math.hypot(dx, dy) || 1;
  state.bolts.push({
    x: ship.x + (dx / d) * 18,
    y: ship.y + (dy / d) * 18,
    vx: (dx / d) * COMBAT.boltSpeed,
    vy: (dy / d) * COMBAT.boltSpeed,
    life: 1.4,
  });
  pushEvent(state, { type: 'laser' });
  return true;
}

export function updateBolts(state, dt) {
  const ship = state.ship;
  const sys = state.currentSystem;

  // player bolts vs drones
  for (const b of state.bolts) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.life -= dt;
    if (b.life <= 0) continue;
    for (const d of sys.drones) {
      if (!d.alive) continue;
      if (dist2(b.x, b.y, d.x, d.y) < 18 * 18) {
        b.life = 0;
        d.hull -= COMBAT.boltDamage;
        pushEvent(state, { type: 'spark', x: b.x, y: b.y });
        if (d.hull <= 0) {
          d.alive = false;
          const reward = Math.round(ECONOMY.droneCredits * salvageMult(state));
          state.credits += reward;
          state.stats.kills += 1;
          pushEvent(state, { type: 'droneDown', x: d.x, y: d.y, reward });
        }
        break;
      }
    }
  }
  state.bolts = state.bolts.filter((b) => b.life > 0);

  // enemy bolts vs player
  for (const b of state.enemyBolts) {
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    b.life -= dt;
    if (b.life <= 0 || state.mode !== 'FLIGHT' || state.warp) continue;
    if (dist2(b.x, b.y, ship.x, ship.y) < (SHIP.radius + 5) * (SHIP.radius + 5)) {
      b.life = 0;
      damagePlayer(state, COMBAT.droneDamage, 'drone');
    }
  }
  state.enemyBolts = state.enemyBolts.filter((b) => b.life > 0);
}

// ---------------------------------------------------------------------------
// drones
// ---------------------------------------------------------------------------

export function updateDrones(state, dt) {
  const ship = state.ship;
  const sys = state.currentSystem;
  for (const d of sys.drones) {
    if (!d.alive) continue;
    const dx = ship.x - d.x;
    const dy = ship.y - d.y;
    const dist = Math.hypot(dx, dy);
    const aggro = !state.warp && state.mode === 'FLIGHT' && dist < 560;

    let tx;
    let ty;
    let speed = COMBAT.droneSpeed * 0.55;
    if (aggro) {
      tx = dx / (dist || 1);
      ty = dy / (dist || 1);
      speed = COMBAT.droneSpeed;
    } else {
      const wp = d.points[d.segIndex];
      const wdx = wp[0] - d.x;
      const wdy = wp[1] - d.y;
      const wd = Math.hypot(wdx, wdy) || 1;
      if (wd < 24) {
        d.segIndex = (d.segIndex + 1) % d.points.length;
        continue;
      }
      tx = wdx / wd;
      ty = wdy / wd;
    }
    d.x += tx * speed * dt;
    d.y += ty * speed * dt;
    d.heading = Math.atan2(ty, tx);

    // shoot
    d.fireCooldown = (d.fireCooldown || 0) - dt;
    if (aggro && dist < 380 && d.fireCooldown <= 0 && state.mode === 'FLIGHT' && !state.warp) {
      d.fireCooldown = 1.6;
      const bs = 400;
      state.enemyBolts.push({
        x: d.x, y: d.y,
        vx: (dx / (dist || 1)) * bs,
        vy: (dy / (dist || 1)) * bs,
        life: 2.2,
      });
      pushEvent(state, { type: 'enemyFire', x: d.x, y: d.y });
    }

    // body-block: don't let drones sit inside planets
    // (cheap: skip — patrol routes are hand-placed clear of bodies)

    // ram the player
    if (!state.warp && state.mode === 'FLIGHT' && dist < SHIP.radius + 13 && ship.mercy <= 0) {
      ship.mercy = 0.7;
      ship.vx += (dx / (dist || 1)) * 160;
      ship.vy += (dy / (dist || 1)) * 160;
      damagePlayer(state, COMBAT.droneDamage, 'drone');
      pushEvent(state, { type: 'scrape', x: ship.x, y: ship.y });
    }
  }
}

// ---------------------------------------------------------------------------
// scanning
// ---------------------------------------------------------------------------

const SCANNABLE = new Set(['planet', 'site', 'anomaly', 'derelict', 'artifact']);

/** Nearest scannable body within range, or null. */
export function nearestScannable(state) {
  const ship = state.ship;
  const range = scanRange(state);
  const r2 = range * range;
  let best = null;
  let bestD = r2;
  for (const body of state.currentSystem.bodies) {
    if (!SCANNABLE.has(body.kind) || body.scanned) continue;
    const p = bodyPosition(body, state.time);
    const d2 = dist2(ship.x, ship.y, p.x, p.y);
    if (d2 < bestD) {
      bestD = d2;
      best = body;
    }
  }
  return best;
}

/** Distance from ship to a body (for prompts). */
export function distToBody(state, body) {
  const p = bodyPosition(body, state.time);
  return Math.hypot(state.ship.x - p.x, state.ship.y - p.y);
}

/**
 * Mark a body scanned: credit the player, append to the discovery log and
 * flag the artifact. Returns the log entry, or null if already scanned.
 */
export function recordDiscovery(state, body) {
  if (!body || body.scanned) return null;
  body.scanned = true;
  const sysName = (state.galaxy.byId[body.systemId] || state.currentSystem).name;
  const credits = discoveryCredits(state, body.kind);
  state.credits += credits;
  const entry = {
    id: body.id,
    name: body.name,
    kind: body.kind,
    system: sysName,
    credits,
    time: state.time,
  };
  state.discoveries.push(entry);
  if (body.kind === 'artifact') state.artifactFound = true;
  pushEvent(state, { type: 'discovery', body, entry });
  return entry;
}

// ---------------------------------------------------------------------------
// jumping between systems
// ---------------------------------------------------------------------------

// The star chart is 2000x1400 map units; the raw jumpFuelCost (base + 0.9/unit)
// would demand ~400 fuel for the shortest hop — more than a base tank holds.
// Scale map distance into gameplay fuel so jumps are tense but reachable.
const MAP_FUEL_DIVISOR = 4;

/** Fuel cost for jumping to `target` from the current system. */
export function jumpCost(state, target) {
  return Math.max(5, Math.round(jumpFuelCost(state.currentSystem, target) / MAP_FUEL_DIVISOR));
}

/**
 * Attempt to start a jump. Returns { ok, cost, reason }.
 * On ok, deducts fuel and sets state.warp; main finishes arrival after the
 * warp timer via arriveAtSystem().
 */
export function startJump(state, target) {
  const from = state.currentSystem;
  if (!from || !target || target.id === from.id) {
    return { ok: false, reason: 'Already here.' };
  }
  if (!from.routes.includes(target.id)) {
    return { ok: false, reason: 'No route to that system.' };
  }
  if (!isSystemUnlocked(target, discoveryCount(state))) {
    return { ok: false, reason: `Requires ${target.unlockDiscoveries} discoveries.` };
  }
  const cost = jumpCost(state, target);
  if (state.ship.fuel < cost) {
    return { ok: false, reason: `Need ${cost.toFixed(0)} fuel (have ${Math.floor(state.ship.fuel)}).` };
  }
  state.ship.fuel -= cost;
  state.warp = { t: 0, dur: 1.5, targetId: target.id };
  state.ship.autopilot = null;
  state.scanning = null;
  pushEvent(state, { type: 'jump', target });
  return { ok: true, cost };
}

export function discoveryCount(state) {
  return state.discoveries.length + (state.unlockOverride || 0);
}

/** Advance warp timer; returns the arrived system or null. */
export function updateWarp(state, dt) {
  if (!state.warp) return null;
  state.warp.t += dt;
  if (state.warp.t >= state.warp.dur) {
    const target = state.galaxy.byId[state.warp.targetId];
    state.warp = null;
    if (target) {
      arriveAtSystem(state, target);
      return target;
    }
  }
  return null;
}

/** Place the ship in a (new) system and mark it visited. */
export function arriveAtSystem(state, sys) {
  state.currentSystem = sys;
  state.visited.add(sys.id);
  const st = sys.station;
  // spawn just "outside" the station approach lane
  state.ship.x = st ? st.x + st.radius + 150 : 0;
  state.ship.y = st ? st.y - 60 : 0;
  state.ship.vx = 0;
  state.ship.vy = 0;
  state.ship.autopilot = null;
  state.ship.heading = Math.PI;
  state.cam.x = state.ship.x;
  state.cam.y = state.ship.y;
  state.bolts = [];
  state.enemyBolts = [];
  state.pings = state.pings || [];
  pushEvent(state, { type: 'arrive', system: sys });
}

// ---------------------------------------------------------------------------
// particles (tiny helper — render.js draws them)
// ----------------------------------------------------------------------- —

export function spawnParticles(state, x, y, opts = {}) {
  const n = opts.count || 8;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const sp = (opts.speed || 60) * (0.4 + Math.random() * 0.8);
    state.particles.push({
      x, y,
      vx: Math.cos(a) * sp + (opts.vx || 0),
      vy: Math.sin(a) * sp + (opts.vy || 0),
      life: (opts.life || 0.8) * (0.6 + Math.random() * 0.7),
      maxLife: opts.life || 0.8,
      size: (opts.size || 3) * (0.6 + Math.random() * 0.8),
      color: opts.color || '#9adfff',
      drag: opts.drag ?? 0.92,
    });
  }
  if (state.particles.length > 600) {
    state.particles.splice(0, state.particles.length - 600);
  }
}

export function updateParticles(state, dt) {
  for (const p of state.particles) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= Math.pow(p.drag, dt * 60);
    p.vy *= Math.pow(p.drag, dt * 60);
    p.life -= dt;
  }
  state.particles = state.particles.filter((p) => p.life > 0);
}

export { CAMERA, JUMP };
