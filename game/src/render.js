// STARLIGHT DRIFT — canvas rendering.
// Draws the flight scene: parallax starfield, per-system nebula, radiation
// zones, asteroid fields, bodies (planets/sites/anomalies/derelicts/artifact),
// station, drones, the ship, bolts, particles and scan FX.
// World coords are centred on the system star; cam is the world-space centre
// of the screen.

import { CANVAS } from './config.js';
import { bodyPosition } from './physics.js';
import { makeRng } from './random.js';

const W = CANVAS.width;
const H = CANVAS.height;

// --- deterministic starfield (module-level, seeded once) ---
let stars = null;
function starfield() {
  if (stars) return stars;
  const rng = makeRng(1337);
  stars = [];
  for (let i = 0; i < 420; i++) {
    const layer = rng.int(0, 2);
    stars.push({
      x: rng.range(-6500, 6500),
      y: rng.range(-4500, 4500),
      par: [0.25, 0.5, 0.85][layer],
      r: rng.range(0.5, layer === 2 ? 2.1 : 1.4),
      tw: rng.range(0, Math.PI * 2),
      ts: rng.range(0.5, 2.5),
      tint: rng.pick(['#cfe0ff', '#ffe9c9', '#9adfff', '#ffffff', '#d8c9ff']),
    });
  }
  return stars;
}

// nebula blobs per system, generated lazily and cached
const nebulaCache = new Map();
function nebulae(sys) {
  if (nebulaCache.has(sys.id)) return nebulaCache.get(sys.id);
  const rng = makeRng(sys.id.length * 7919 + sys.mapX);
  const blobs = [];
  for (let i = 0; i < 4; i++) {
    blobs.push({
      x: rng.range(-2200, 2200),
      y: rng.range(-1600, 1600),
      r: rng.range(500, 1100),
      hue: rng.pick([0, 40, 190, 280, 320]),
    });
  }
  nebulaCache.set(sys.id, blobs);
  return blobs;
}

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// ---------------------------------------------------------------------------
// background
// ---------------------------------------------------------------------------

export function drawBackground(ctx, state) {
  const cam = state.cam;
  ctx.fillStyle = '#04060d';
  ctx.fillRect(0, 0, W, H);

  // nebula — big soft radial gradients, slow parallax
  const sys = state.currentSystem;
  const [r, g, b] = hexToRgb(sys.starColor || '#9adfff');
  for (const blob of nebulae(sys)) {
    const sx = blob.x * 0.3 - cam.x * 0.3 + W / 2;
    const sy = blob.y * 0.3 - cam.y * 0.3 + H / 2;
    const rad = blob.r;
    if (sx < -rad || sx > W + rad || sy < -rad || sy > H + rad) continue;
    const grad = ctx.createRadialGradient(sx, sy, 0, sx, sy, rad);
    grad.addColorStop(0, `rgba(${r},${g},${b},0.075)`);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(sx - rad, sy - rad, rad * 2, rad * 2);
  }

  // starfield with 3 parallax layers + twinkle
  const t = state.time;
  for (const s of starfield()) {
    const px = s.x - cam.x * s.par + W / 2;
    const py = s.y - cam.y * s.par + H / 2;
    // wrap into view
    let sx = px % (W + 80);
    if (sx < -40) sx += W + 80;
    sx -= 40;
    let sy = py % (H + 80);
    if (sy < -40) sy += H + 80;
    sy -= 40;
    if (sx < -4 || sx > W + 4 || sy < -4 || sy > H + 4) continue;
    const tw = 0.55 + 0.45 * Math.sin(t * s.ts + s.tw);
    ctx.globalAlpha = tw;
    ctx.fillStyle = s.tint;
    ctx.beginPath();
    ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// HUD panels (approximated) that world-space name labels must never slide
// underneath — a label may be omitted, but never drawn half-hidden.
const LABEL_KEEP_OUT = [
  { x: 0, y: 0, w: W, h: 60 },                    // top bar
  { x: W - 300, y: 58, w: 300, h: H - 70 },       // discovery log
  { x: 8, y: H - 200, w: 236, h: 196 },           // minimap
  { x: 0, y: H - 26, w: W, h: 26 },                // bottom controls-hint strip
];

// `baselineY` is the text baseline; `halfW` is half the label's pixel width.
// Labels are also dropped when they would leave the canvas entirely.
function labelHitsPanel(sx, baselineY, halfW) {
  const top = baselineY - 13;
  const bottom = baselineY + 4;
  if (top < 0 || bottom > H) return true;
  for (const p of LABEL_KEEP_OUT) {
    if (sx + halfW > p.x && sx - halfW < p.x + p.w && bottom > p.y && top < p.y + p.h) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// bodies
// ---------------------------------------------------------------------------

function drawPlanet(ctx, body, x, y, t, screenScale) {
  const r = body.radius * screenScale;
  const col = body.color;

  // base sphere with vertical gradient
  const grad = ctx.createRadialGradient(x - r * 0.35, y - r * 0.4, r * 0.1, x, y, r);
  grad.addColorStop(0, lighten(col, 0.35));
  grad.addColorStop(0.55, col);
  grad.addColorStop(1, darken(col, 0.45));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();

  // banded atmosphere for larger planets
  if (r > 26) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.globalAlpha = 0.16;
    for (let i = -2; i <= 2; i++) {
      ctx.fillStyle = i % 2 ? '#ffffff' : darken(col, 0.3);
      const by = y + i * r * 0.32 + Math.sin(t * 0.2 + i) * 2;
      ctx.fillRect(x - r, by - r * 0.09, r * 2, r * 0.18);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // craters for rocky worlds
  if (body.name && /Ashfall|Gravemind|Caldera|Meridian|Cinderholme|Threshold/i.test(body.name)) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    const craters = [[-0.3, -0.2, 0.22], [0.25, 0.1, 0.16], [0.05, 0.42, 0.12], [-0.15, 0.35, 0.1]];
    for (const [cx, cy, cr] of craters) {
      ctx.beginPath();
      ctx.arc(x + cx * r, y + cy * r, cr * r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ring for select planets (hash by name so it's stable)
  const ringed = /Ishkara|Ashen Veil|Meridian|Threshold|Tarragon/i.test(body.name);
  if (ringed && r > 24) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.42);
    ctx.scale(1, 0.32);
    ctx.strokeStyle = 'rgba(230,220,200,0.5)';
    ctx.lineWidth = r * 0.16;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(230,220,200,0.25)';
    ctx.lineWidth = r * 0.3;
    ctx.beginPath();
    ctx.arc(0, 0, r * 2.0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // night-side shading
  const shade = ctx.createRadialGradient(x + r * 0.4, y + r * 0.4, r * 0.2, x, y, r * 1.1);
  shade.addColorStop(0, 'rgba(0,0,0,0.35)');
  shade.addColorStop(0.7, 'rgba(0,0,0,0.05)');
  shade.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function drawAnomaly(ctx, body, x, y, t) {
  const pulse = 0.6 + 0.4 * Math.sin(t * 2.2 + body.orbitPhase);
  const r = body.radius;
  const grad = ctx.createRadialGradient(x, y, 0, x, y, r * 2.6);
  grad.addColorStop(0, hexA(body.color, 0.5 * pulse));
  grad.addColorStop(0.5, hexA(body.color, 0.16 * pulse));
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r * 2.6, 0, Math.PI * 2);
  ctx.fill();

  // dark core + swirling arcs
  ctx.fillStyle = '#0a0d18';
  ctx.beginPath();
  ctx.arc(x, y, r * 0.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = hexA(body.color, 0.8 * pulse);
  ctx.lineWidth = 1.6;
  for (let i = 0; i < 3; i++) {
    const a0 = t * (0.6 + i * 0.23) + i * 2.1;
    ctx.beginPath();
    ctx.arc(x, y, r * (1.1 + i * 0.35), a0, a0 + Math.PI * 0.8);
    ctx.stroke();
  }
}

function drawDerelict(ctx, body, x, y, t) {
  const r = body.radius;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(Math.sin(t * 0.3 + body.orbitPhase) * 0.2);
  // jagged broken hull
  ctx.fillStyle = '#3a4152';
  ctx.strokeStyle = '#59637a';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-r, -r * 0.4);
  ctx.lineTo(-r * 0.2, -r * 0.9);
  ctx.lineTo(r * 0.5, -r * 0.5);
  ctx.lineTo(r * 0.9, r * 0.2);
  ctx.lineTo(r * 0.3, r * 0.7);
  ctx.lineTo(-r * 0.4, r * 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // broken spar
  ctx.strokeStyle = '#4a5266';
  ctx.beginPath();
  ctx.moveTo(r * 0.5, -r * 0.5);
  ctx.lineTo(r * 1.5, -r * 1.3);
  ctx.moveTo(r * 0.9, r * 0.2);
  ctx.lineTo(r * 1.7, r * 0.8);
  ctx.stroke();
  // dim running lights
  const blink = Math.sin(t * 3 + body.orbitPhase) > 0 ? 1 : 0.15;
  ctx.fillStyle = `rgba(255,90,70,${blink})`;
  ctx.beginPath();
  ctx.arc(-r * 0.2, -r * 0.3, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = `rgba(120,220,255,${1 - blink * 0.7})`;
  ctx.beginPath();
  ctx.arc(r * 0.4, r * 0.3, 2.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawArtifact(ctx, body, x, y, t) {
  const r = body.radius;
  const pulse = 0.75 + 0.25 * Math.sin(t * 1.7);
  const grad = ctx.createRadialGradient(x, y, 0, x, y, r * 3.2);
  grad.addColorStop(0, `rgba(190,255,240,${0.55 * pulse})`);
  grad.addColorStop(0.4, `rgba(122,255,212,${0.2 * pulse})`);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, r * 3.2, 0, Math.PI * 2);
  ctx.fill();

  // impossible-metal octahedron, slowly rotating
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(t * 0.4);
  ctx.scale(1, 0.55);
  ctx.fillStyle = '#eafff8';
  ctx.strokeStyle = '#7affd4';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.5);
  ctx.lineTo(r, 0);
  ctx.lineTo(0, r * 1.5);
  ctx.lineTo(-r, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -r * 1.5);
  ctx.lineTo(0, r * 1.5);
  ctx.moveTo(-r, 0);
  ctx.lineTo(r, 0);
  ctx.strokeStyle = 'rgba(122,255,212,0.6)';
  ctx.stroke();
  ctx.restore();
}

function drawSite(ctx, body, x, y, t) {
  // compact outpost marker for 'site' bodies (the big station is drawn separately)
  const r = body.radius;
  ctx.save();
  ctx.translate(x, y);
  const rot = t * 0.25;
  ctx.strokeStyle = hexA(body.color, 0.9);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.75, rot, rot + Math.PI * 1.2);
  ctx.stroke();
  ctx.fillStyle = hexA(body.color, 0.35);
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#e8f6ff';
  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawBody(ctx, body, sx, sy, t) {
  switch (body.kind) {
    case 'planet': drawPlanet(ctx, body, sx, sy, t, 1); break;
    case 'anomaly': drawAnomaly(ctx, body, sx, sy, t); break;
    case 'derelict': drawDerelict(ctx, body, sx, sy, t); break;
    case 'artifact': drawArtifact(ctx, body, sx, sy, t); break;
    case 'site': drawSite(ctx, body, sx, sy, t); break;
    default: break;
  }
}

// ---------------------------------------------------------------------------
// station
// ---------------------------------------------------------------------------

export function drawStation(ctx, state, sx, sy) {
  const st = state.currentSystem.station;
  if (!st) return;
  const r = st.radius;
  const t = state.time;
  ctx.save();
  ctx.translate(sx, sy);

  // dock ring
  ctx.strokeStyle = hexA(st.color, 0.35);
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 8]);
  ctx.beginPath();
  ctx.arc(0, 0, st.dockRange, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // rotating habitat ring
  ctx.save();
  ctx.rotate(t * 0.12);
  ctx.strokeStyle = hexA(st.color, 0.8);
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.5, 0, Math.PI * 0.7);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.5, Math.PI, Math.PI * 1.7);
  ctx.stroke();
  ctx.restore();

  // core
  const grad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 2, 0, 0, r);
  grad.addColorStop(0, lighten(st.color, 0.4));
  grad.addColorStop(1, darken(st.color, 0.3));
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // blinking nav lights
  for (let i = 0; i < 4; i++) {
    const a = t * 0.8 + (i * Math.PI) / 2;
    const lx = Math.cos(a) * r * 1.5;
    const ly = Math.sin(a) * r * 1.5;
    const on = Math.sin(t * 4 + i * 1.7) > 0;
    ctx.fillStyle = on ? '#7affd4' : 'rgba(122,255,212,0.15)';
    ctx.beginPath();
    ctx.arc(lx, ly, 2.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// hazards
// ---------------------------------------------------------------------------

function drawAsteroidRock(ctx, rock, t) {
  ctx.save();
  ctx.translate(rock.x, rock.y);
  ctx.rotate(t * rock.spin);
  ctx.fillStyle = '#4a4238';
  ctx.strokeStyle = '#6b5f4d';
  ctx.lineWidth = 1;
  ctx.beginPath();
  const n = rock.verts.length;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = rock.radius * rock.verts[i];
    const px = Math.cos(a) * rr;
    const py = Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  // crater shade
  ctx.fillStyle = 'rgba(0,0,0,0.2)';
  ctx.beginPath();
  ctx.arc(rock.radius * 0.2, rock.radius * 0.15, rock.radius * 0.28, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// ship, drones, bolts, particles, fx
// ---------------------------------------------------------------------------

export function drawShip(ctx, state) {
  const ship = state.ship;
  const sx = ship.x - state.cam.x + W / 2;
  const sy = ship.y - state.cam.y + H / 2;
  const heading = ship.heading ?? -Math.PI / 2;
  const bank = ship.bank || 0;

  ctx.save();
  ctx.translate(sx, sy);
  ctx.rotate(heading + Math.PI / 2); // sprite drawn nose-up
  ctx.transform(1, 0, bank * 0.35, 1, 0, 0); // banking skew

  // engine flame
  if (ship.thrusting && !state.warp) {
    const flick = 0.75 + 0.25 * Math.sin(state.time * 42) * Math.sin(state.time * 17);
    const flameLen = 16 + 10 * flick;
    const grad = ctx.createLinearGradient(0, 8, 0, 8 + flameLen);
    grad.addColorStop(0, 'rgba(140,220,255,0.95)');
    grad.addColorStop(0.4, 'rgba(80,160,255,0.7)');
    grad.addColorStop(1, 'rgba(60,80,200,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-4.5, 8);
    ctx.lineTo(0, 8 + flameLen);
    ctx.lineTo(4.5, 8);
    ctx.closePath();
    ctx.fill();
  }

  // dart hull
  const grad = ctx.createLinearGradient(0, -14, 0, 10);
  grad.addColorStop(0, '#e8f2ff');
  grad.addColorStop(0.5, '#9fb8d8');
  grad.addColorStop(1, '#4a5f85');
  ctx.fillStyle = grad;
  ctx.strokeStyle = '#d8ecff';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(0, -14);          // nose
  ctx.lineTo(4.5, -4);         // right intake
  ctx.lineTo(11, 7);           // right wing
  ctx.lineTo(5, 5);
  ctx.lineTo(3.5, 10);         // tail right
  ctx.lineTo(-3.5, 10);        // tail left
  ctx.lineTo(-5, 5);
  ctx.lineTo(-11, 7);          // left wing
  ctx.lineTo(-4.5, -4);        // left intake
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // cockpit
  ctx.fillStyle = '#57e6ff';
  ctx.beginPath();
  ctx.ellipse(0, -4, 2.2, 4.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // wing lights
  ctx.fillStyle = 'rgba(255,80,80,0.9)';
  ctx.beginPath();
  ctx.arc(-9.5, 6, 1.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(80,255,140,0.9)';
  ctx.beginPath();
  ctx.arc(9.5, 6, 1.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // scan progress ring around ship
  if (state.scanning && state.scanning.t > 0) {
    const p = state.scanning.body;
    const bp = bodyPosition(p, state.time);
    const bx = bp.x - state.cam.x + W / 2;
    const by = bp.y - state.cam.y + H / 2;
    const prog = Math.min(1, state.scanning.t / 1.2);
    ctx.strokeStyle = 'rgba(122,255,212,0.9)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(bx, by, p.radius + 10 + prog * 26, -Math.PI / 2, -Math.PI / 2 + prog * Math.PI * 2);
    ctx.stroke();
  }
}

export function drawDrones(ctx, state) {
  const sys = state.currentSystem;
  for (const d of sys.drones) {
    if (!d.alive) continue;
    const sx = d.x - state.cam.x + W / 2;
    const sy = d.y - state.cam.y + H / 2;
    if (sx < -40 || sx > W + 40 || sy < -40 || sy > H + 40) continue;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate((d.heading ?? 0) + Math.PI / 2);
    // hostile dart — angular, red-lit
    ctx.fillStyle = '#2a1218';
    ctx.strokeStyle = '#ff5a5a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -11);
    ctx.lineTo(8, 4);
    ctx.lineTo(3, 8);
    ctx.lineTo(-3, 8);
    ctx.lineTo(-8, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    const blink = Math.sin(state.time * 6 + d.x) > 0;
    ctx.fillStyle = blink ? '#ff4040' : 'rgba(255,64,64,0.2)';
    ctx.beginPath();
    ctx.arc(0, -2, 2.6, 0, Math.PI * 2);
    ctx.fill();
    // hull pips when damaged
    if (d.hull < 40) {
      ctx.fillStyle = 'rgba(0,0,0,0.5)';
      ctx.fillRect(-10, 11, 20, 3);
      ctx.fillStyle = '#ff8040';
      ctx.fillRect(-10, 11, 20 * Math.max(0, d.hull / 40), 3);
    }
    ctx.restore();
  }
}

function drawBolt(ctx, b, color, w) {
  const sx = b.x - b._camX;
  const sy = b.y - b._camY;
  const tl = 0.016;
  const tx = b.x - b.vx * tl;
  const ty = b.y - b.vy * tl;
  ctx.strokeStyle = color;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(tx - b._camX, ty - b._camY);
  ctx.lineTo(sx, sy);
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(sx, sy, w * 0.7, 0, Math.PI * 2);
  ctx.fill();
}

export function drawBolts(ctx, state) {
  const camX = state.cam.x - W / 2;
  const camY = state.cam.y - H / 2;
  for (const b of state.bolts) {
    b._camX = camX; b._camY = camY;
    drawBolt(ctx, b, 'rgba(90,220,255,0.9)', 3);
  }
  for (const b of state.enemyBolts) {
    b._camX = camX; b._camY = camY;
    drawBolt(ctx, b, 'rgba(255,120,80,0.9)', 3);
  }
}

export function drawParticles(ctx, state) {
  const camX = state.cam.x - W / 2;
  const camY = state.cam.y - H / 2;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const p of state.particles) {
    const sx = p.x - camX;
    const sy = p.y - camY;
    if (sx < -20 || sx > W + 20 || sy < -20 || sy > H + 20) continue;
    const a = Math.max(0, p.life / p.maxLife);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.arc(sx, sy, p.size * a + 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

export function drawScanFx(ctx, state) {
  // expanding discovery rings
  for (const fx of state.scanFx) {
    const sx = fx.x - state.cam.x + W / 2;
    const sy = fx.y - state.cam.y + H / 2;
    const prog = fx.t / fx.dur;
    const r = 10 + prog * 90;
    const a = (1 - prog) * 0.8;
    ctx.strokeStyle = `rgba(122,255,212,${a})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = `rgba(122,255,212,${a * 0.4})`;
    ctx.beginPath();
    ctx.arc(sx, sy, r * 0.7, 0, Math.PI * 2);
    ctx.stroke();
  }
  // waypoint marker
  if (state.ship.autopilot) {
    const sx = state.ship.autopilot.x - state.cam.x + W / 2;
    const sy = state.ship.autopilot.y - state.cam.y + H / 2;
    const pulse = 4 + Math.sin(state.time * 5) * 1.5;
    ctx.strokeStyle = 'rgba(122,255,212,0.8)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx - pulse - 4, sy); ctx.lineTo(sx - pulse, sy);
    ctx.moveTo(sx + pulse, sy); ctx.lineTo(sx + pulse + 4, sy);
    ctx.moveTo(sx, sy - pulse - 4); ctx.lineTo(sx, sy - pulse);
    ctx.moveTo(sx, sy + pulse); ctx.lineTo(sx, sy + pulse + 4);
    ctx.stroke();
  }
}

// ---------------------------------------------------------------------------
// full flight scene
// ---------------------------------------------------------------------------

export function drawFlightScene(ctx, state) {
  drawBackground(ctx, state);
  const camX = state.cam.x - W / 2;
  const camY = state.cam.y - H / 2;
  const sys = state.currentSystem;
  const t = state.time;

  const toScreen = (wx, wy) => [wx - camX, wy - camY];

  // radiation zones (under everything else)
  for (const hz of sys.hazards) {
    if (hz.kind === 'radiation') {
      const [sx, sy] = toScreen(hz.x, hz.y);
      if (sx > -hz.radius && sx < W + hz.radius && sy > -hz.radius && sy < H + hz.radius) {
        drawRadiationAt(ctx, sx, sy, hz.radius, t, hz.x);
      }
    }
  }

  // asteroid fields
  for (const hz of sys.hazards) {
    if (hz.kind !== 'asteroid') continue;
    for (const rock of hz.rocks) {
      const [sx, sy] = toScreen(rock.x, rock.y);
      if (sx < -40 || sx > W + 40 || sy < -40 || sy > H + 40) continue;
      ctx.save();
      ctx.translate(sx - rock.x, sy - rock.y);
      drawAsteroidRock(ctx, rock, t);
      ctx.restore();
    }
  }

  // bodies
  for (const body of sys.bodies) {
    const p = bodyPosition(body, t);
    const [sx, sy] = toScreen(p.x, p.y);
    const rr = body.radius + (body.orbit ? body.orbit * 0.4 : 0) + 30;
    if (sx < -rr || sx > W + rr || sy < -rr || sy > H + rr) continue;
    drawBody(ctx, body, sx, sy, t);
    // scanned marker
    if (body.scanned) {
      ctx.strokeStyle = 'rgba(122,255,212,0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(sx, sy, body.radius + 6, 0, Math.PI * 2);
      ctx.stroke();
    }
    // name label when reasonably close to screen centre (and not under a panel)
    const dShip = Math.hypot(p.x - state.ship.x, p.y - state.ship.y);
    const labelY = sy + body.radius + 16;
    if (dShip < 700 && !labelHitsPanel(sx, labelY, body.name.length * 3.4 + 6)) {
      ctx.fillStyle = 'rgba(200,220,255,0.75)';
      ctx.font = '11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText(body.name, sx, labelY);
    }
  }

  // station
  if (sys.station) {
    const [sx, sy] = toScreen(sys.station.x, sys.station.y);
    if (sx > -200 && sx < W + 200 && sy > -200 && sy < H + 200) {
      drawStation(ctx, state, sx, sy);
      const dShip = Math.hypot(sys.station.x - state.ship.x, sys.station.y - state.ship.y);
      const labelY = sy - sys.station.radius - 14;
      if (dShip < 800 && !labelHitsPanel(sx, labelY, sys.station.name.length * 3.7 + 6)) {
        ctx.fillStyle = 'rgba(200,220,255,0.8)';
        ctx.font = '12px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(sys.station.name, sx, labelY);
      }
    }
  }

  drawDrones(ctx, state);
  drawBolts(ctx, state);
  drawShip(ctx, state);
  drawParticles(ctx, state);
  drawScanFx(ctx, state);

  // warp streak overlay
  if (state.warp) {
    const p = Math.min(1, state.warp.t / state.warp.dur);
    ctx.fillStyle = `rgba(4,6,13,${p * 0.85})`;
    ctx.fillRect(0, 0, W, H);
    const cx = W / 2;
    const cy = H / 2;
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2 + state.time * 3;
      const len = 40 + p * 220;
      const r0 = p * 60;
      ctx.strokeStyle = `rgba(122,255,212,${0.5 * (1 - p * 0.5)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * (r0 + len), cy + Math.sin(a) * (r0 + len));
      ctx.stroke();
    }
  }
}

// radiation drawn in screen space (positions already converted)
function drawRadiationAt(ctx, sx, sy, radius, t, seedX) {
  const pulse = 0.5 + 0.5 * Math.sin(t * 1.8 + seedX);
  const grad = ctx.createRadialGradient(sx, sy, radius * 0.2, sx, sy, radius);
  grad.addColorStop(0, `rgba(255,70,90,${0.10 + 0.05 * pulse})`);
  grad.addColorStop(0.8, `rgba(200,40,80,${0.05 + 0.03 * pulse})`);
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(sx, sy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = `rgba(255,90,110,${0.25 + 0.2 * pulse})`;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([10, 14]);
  ctx.beginPath();
  ctx.arc(sx, sy, radius, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
}

// ---------------------------------------------------------------------------
// colour helpers
// ---------------------------------------------------------------------------

export function hexA(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function lighten(hex, amt) {
  return shade(hex, amt);
}
function darken(hex, amt) {
  return shade(hex, -amt);
}
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, ((n >> 16) & 255) + amt * 255));
  const g = Math.max(0, Math.min(255, ((n >> 8) & 255) + amt * 255));
  const b = Math.max(0, Math.min(255, (n & 255) + amt * 255));
  return `rgb(${r | 0},${g | 0},${b | 0})`;
}
