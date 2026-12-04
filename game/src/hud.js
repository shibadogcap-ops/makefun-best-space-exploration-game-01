// STARLIGHT DRIFT — HUD & screens, all drawn on canvas.
// Top bar (fuel/credits/hull/shields/system/objective), discovery log panel,
// minimap, star map, dock screen, title, pause, game over and victory.
// Clickable regions are recorded while drawing; hitTest() maps a click to an
// action string that main.js dispatches.

import { CANVAS, FUEL, SCAN, PROGRESSION, UPGRADES } from './config.js';
import { MAP, getSystem, isSystemUnlocked } from './world.js';
import {
  scanRange, discoveryCount, jumpCost, maxFuel, maxShields, maxHull,
  nearestScannable, distToBody,
} from './physics.js';
import { drawBackground, hexA } from './render.js';

const W = CANVAS.width;
const H = CANVAS.height;

let regions = [];

export function resetRegions() {
  regions = [];
}

function region(x, y, w, h, action) {
  regions.push({ x, y, w, h, action });
}

/** Map a canvas-space click to an action string, or null. */
export function hitTest(x, y) {
  for (let i = regions.length - 1; i >= 0; i--) {
    const r = regions[i];
    if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return r.action;
  }
  return null;
}

// ---------------------------------------------------------------------------
// small drawing helpers
// ---------------------------------------------------------------------------

function panel(ctx, x, y, w, h, fill = 'rgba(8,14,30,0.82)', stroke = '#2a3d66') {
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

function text(ctx, str, x, y, { size = 13, color = '#cfe0ff', align = 'left', bold = false, alpha = 1 } = {}) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.font = `${bold ? 'bold ' : ''}${size}px monospace`;
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(str, x, y);
  ctx.restore();
}

function bar(ctx, x, y, w, h, frac, color, back = '#101a30') {
  ctx.fillStyle = back;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w * Math.max(0, Math.min(1, frac)), h);
  ctx.strokeStyle = 'rgba(140,180,255,0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

// Word-wrap `str` to `maxW` pixels (monospace). Returns an array of lines.
function wrapText(ctx, str, maxW, opts = {}) {
  ctx.save();
  ctx.font = `${opts.bold ? 'bold ' : ''}${opts.size || 12}px monospace`;
  const words = String(str).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? `${cur} ${w}` : w;
    if (cur && ctx.measureText(t).width > maxW) {
      lines.push(cur);
      cur = w;
    } else {
      cur = t;
    }
  }
  if (cur) lines.push(cur);
  ctx.restore();
  return lines;
}

// Draw `str` wrapped to `maxW` starting at (x, y); returns height consumed.
function drawWrapped(ctx, str, x, y, maxW, opts = {}) {
  const lh = Math.round((opts.size || 12) * 1.45);
  const lines = wrapText(ctx, str, maxW, opts);
  lines.forEach((line, i) => text(ctx, line, x, y + i * lh, opts));
  return lines.length * lh;
}

function fmtTime(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function fmtCredits(n) {
  return n.toLocaleString('en-US');
}

// ---------------------------------------------------------------------------
// FLIGHT hud
// ---------------------------------------------------------------------------

export function drawFlightHud(ctx, state) {
  const ship = state.ship;
  const sys = state.currentSystem;

  // ---- top bar ----
  ctx.fillStyle = 'rgba(6,10,22,0.88)';
  ctx.fillRect(0, 0, W, 54);
  ctx.fillStyle = '#1b2a4a';
  ctx.fillRect(0, 54, W, 1);

  text(ctx, sys.name.toUpperCase(), 16, 22, { size: 15, color: '#9adfff', bold: true });
  text(ctx, sys.starName, 16, 40, { size: 10, color: '#5a7199' });

  const mf = maxFuel(state);
  const fuelFrac = ship.fuel / mf;
  text(ctx, 'FUEL', 190, 20, { size: 10, color: '#7a8db0' });
  bar(ctx, 190, 26, 150, 12, fuelFrac, fuelFrac < 0.22 ? '#ff6a5c' : '#5ad08a');
  text(ctx, `${Math.ceil(ship.fuel)}/${Math.round(mf)}`, 190, 52, { size: 9, color: '#8fa3c8' });

  text(ctx, `CR ${fmtCredits(state.credits)}`, 360, 34, { size: 14, color: '#ffd98a', bold: true });

  const mh = maxHull(state);
  const ms = maxShields(state);
  text(ctx, 'HULL', 500, 20, { size: 10, color: '#7a8db0' });
  bar(ctx, 500, 26, 120, 9, ship.hull / mh, ship.hull / mh < 0.3 ? '#ff5a5a' : '#5ad08a');
  text(ctx, 'SHD', 500, 46, { size: 10, color: '#7a8db0' });
  bar(ctx, 540, 42, 80, 7, ship.shields / ms, '#5ac8ff');

  // objective
  const visited = state.visited.size;
  const obj = state.artifactFound
    ? 'ARTIFACT RECOVERED — SURVIVE'
    : `FIND THE PRECURSOR ARTIFACT — VISIT ${visited}/${PROGRESSION.systemsToVisit} SYSTEMS`;
  text(ctx, obj, W - 20, 22, { size: 11, color: '#b48cff', align: 'right' });
  text(ctx, `DISCOVERIES ${state.discoveries.length}`, W - 20, 40, { size: 10, color: '#7a8db0', align: 'right' });

  // ---- discovery log (right) ----
  drawDiscoveryLog(ctx, state);

  // ---- minimap (bottom-left) ----
  drawMinimap(ctx, state);

  // ---- contextual prompts (bottom centre) ----
  drawPrompts(ctx, state);

  // ---- banner ----
  if (state.banner) {
    const b = state.banner;
    const a = Math.min(1, b.t / 0.4) * Math.min(1, (b.dur - b.t) / 0.8);
    ctx.save();
    ctx.globalAlpha = Math.max(0, a);
    text(ctx, b.text, W / 2, 110, { size: 26, color: '#b8ffe8', align: 'center', bold: true });
    if (b.sub) text(ctx, b.sub, W / 2, 136, { size: 12, color: '#9adfff', align: 'center' });
    ctx.restore();
  }

  // ---- transient message ----
  if (state.message && state.message.t > 0) {
    text(ctx, state.message.text, W / 2, H - 96, { size: 13, color: '#ffd98a', align: 'center' });
  }

  // ---- controls hint ----
  text(ctx, 'WASD thrust · CLICK waypoint · E scan/dock · SPACE fire · M map · ESC pause · N mute',
    W / 2, H - 14, { size: 10, color: 'rgba(122,144,180,0.55)', align: 'center' });
}

function drawDiscoveryLog(ctx, state) {
  const x = W - 292;
  const y = 66;
  const w = 276;
  const h = H - y - 12;
  panel(ctx, x, y, w, h, 'rgba(6,10,22,0.78)');
  text(ctx, 'DISCOVERY LOG', x + 12, y + 20, { size: 12, color: '#9adfff', bold: true });
  text(ctx, `${state.discoveries.length} found`, x + w - 12, y + 20, { size: 10, color: '#5a7199', align: 'right' });

  const rowH = 34;
  const maxRows = Math.floor((h - 34) / rowH);
  const list = state.discoveries;
  const scroll = state.logScroll || 0;
  const start = Math.max(0, list.length - maxRows - scroll);
  const end = Math.min(list.length, start + maxRows);

  if (list.length === 0) {
    text(ctx, 'No discoveries yet.', x + 12, y + 48, { size: 11, color: '#44557a' });
    text(ctx, 'Fly near a body and press E to scan.', x + 12, y + 66, { size: 10, color: '#3a4a6e' });
    return;
  }
  for (let i = start; i < end; i++) {
    const d = list[i];
    const ry = y + 30 + (i - start) * rowH;
    const colors = {
      planet: '#6fb7ff', site: '#9adfff', anomaly: '#b48cff',
      derelict: '#8a93a8', artifact: '#7affd4',
    };
    ctx.fillStyle = colors[d.kind] || '#9adfff';
    ctx.fillRect(x + 10, ry + 3, 4, 4);
    text(ctx, d.name, x + 20, ry + 14, { size: 11, color: '#dfe9ff', bold: true });
    text(ctx, `${d.kind} · ${d.system} · +${d.credits}cr`, x + 20, ry + 27, { size: 9, color: '#7a8db0' });
  }
}

function drawMinimap(ctx, state) {
  const mw = 216;
  const mh = 150;
  const x = 14;
  const y = H - mh - 34;
  panel(ctx, x, y, mw, mh, 'rgba(6,10,22,0.8)');
  text(ctx, 'SYSTEM MAP', x + 10, y + 16, { size: 10, color: '#5a7199' });

  const span = 3400; // half-extent of flight space
  const sx = (wx) => x + 12 + ((wx + span) / (span * 2)) * (mw - 24);
  const sy = (wy) => y + 26 + ((wy + span) / (span * 2)) * (mh - 38);

  // hazard hints
  ctx.strokeStyle = 'rgba(255,90,110,0.18)';
  for (const hz of state.currentSystem.hazards) {
    if (hz.kind === 'radiation') {
      ctx.beginPath();
      ctx.arc(sx(hz.x), sy(hz.y), (hz.radius / (span * 2)) * (mw - 24), 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  // bodies
  for (const b of state.currentSystem.bodies) {
    const p = { x: b.x, y: b.y };
    ctx.fillStyle = b.scanned ? (b.color || '#9adfff') : 'rgba(120,140,180,0.4)';
    ctx.beginPath();
    ctx.arc(sx(p.x), sy(p.y), b.kind === 'artifact' ? 3.4 : 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  // station
  const st = state.currentSystem.station;
  if (st) {
    ctx.fillStyle = '#7affd4';
    ctx.fillRect(sx(st.x) - 3, sy(st.y) - 3, 6, 6);
  }
  // waypoint
  if (state.ship.autopilot) {
    ctx.strokeStyle = '#7affd4';
    ctx.beginPath();
    ctx.moveTo(sx(state.ship.autopilot.x) - 4, sy(state.ship.autopilot.y));
    ctx.lineTo(sx(state.ship.autopilot.x) + 4, sy(state.ship.autopilot.y));
    ctx.moveTo(sx(state.ship.autopilot.x), sy(state.ship.autopilot.y) - 4);
    ctx.lineTo(sx(state.ship.autopilot.x), sy(state.ship.autopilot.y) + 4);
    ctx.stroke();
  }
  // ship arrow
  const shx = sx(state.ship.x);
  const shy = sy(state.ship.y);
  ctx.save();
  ctx.translate(shx, shy);
  ctx.rotate(state.ship.heading ?? 0);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(5, 0); ctx.lineTo(-3.5, -3); ctx.lineTo(-3.5, 3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawPrompts(ctx, state) {
  const ship = state.ship;
  const st = state.currentSystem.station;
  const inDock = st && Math.hypot(ship.x - st.x, ship.y - st.y) <= st.dockRange;

  let prompt = null;
  let sub = null;
  let target = null;
  if (inDock && state.mode === 'FLIGHT' && !state.warp) {
    prompt = `[E] DOCK — ${st.name}`;
  } else if (state.mode === 'FLIGHT' && !state.warp) {
    target = nearestScannable(state);
    if (target && state.scanning) {
      const p = Math.min(1, state.scanning.t / SCAN.scanTimeSec);
      prompt = `SCANNING ${target.name.toUpperCase()} — ${Math.round(p * 100)}%`;
    } else if (target) {
      const d = Math.round(distToBody(state, target));
      prompt = `[E] SCAN — ${target.name}`;
      sub = `${d}u · range ${Math.round(scanRange(state))}u`;
    } else if (ship.fuel <= 0) {
      prompt = 'OUT OF FUEL — drift only. Dock to refuel [M] for star map';
    }
  }

  if (prompt) {
    const y = H - 128;
    ctx.save();
    ctx.globalAlpha = 0.92;
    panel(ctx, W / 2 - 260, y - 14, 520, sub ? 52 : 34, 'rgba(8,16,34,0.85)', '#3a5a8a');
    text(ctx, prompt, W / 2, y + 8, { size: 14, color: '#b8ffe8', align: 'center', bold: true });
    if (sub) text(ctx, sub, W / 2, y + 26, { size: 10, color: '#7a8db0', align: 'center' });
    ctx.restore();
    // the scan prompt doubles as a clickable SCAN button
    if (target && !state.scanning && state.mode === 'FLIGHT') {
      region(W / 2 - 260, y - 14, 520, sub ? 52 : 34, 'scan');
    }
  }

  // radiation warning
  if (ship.inRadiation && state.mode === 'FLIGHT') {
    const blink = Math.sin(state.time * 8) > 0;
    if (blink) {
      text(ctx, '!! RADIATION — SHIELDS DRAINING', W / 2, 76, { size: 13, color: '#ff8090', align: 'center', bold: true });
    }
  }
}

// ---------------------------------------------------------------------------
// STARMAP screen
// ---------------------------------------------------------------------------

const MAP_AREA = { x: 30, y: 66, w: W - 380, h: H - 96 };

function mapTransform() {
  const scale = Math.min(MAP_AREA.w / MAP.width, MAP_AREA.h / MAP.height);
  const ox = MAP_AREA.x + (MAP_AREA.w - MAP.width * scale) / 2;
  const oy = MAP_AREA.y + (MAP_AREA.h - MAP.height * scale) / 2;
  return { scale, ox, oy };
}

export function starmapNodePos(sys) {
  const { scale, ox, oy } = mapTransform();
  return { x: ox + sys.mapX * scale, y: oy + sys.mapY * scale, r: 20 };
}

export function drawStarmap(ctx, state) {
  drawBackground(ctx, state);
  ctx.fillStyle = 'rgba(3,6,14,0.72)';
  ctx.fillRect(0, 0, W, H);

  const dc = discoveryCount(state);
  const cur = state.currentSystem;
  const sel = state.starmapSel || cur.id;

  text(ctx, 'STAR MAP — JUMP ROUTES', 30, 40, { size: 20, color: '#9adfff', bold: true });
  text(ctx, `Discoveries: ${dc} · Fuel: ${Math.floor(state.ship.fuel)}`, 30, 58, { size: 11, color: '#7a8db0' });

  const { scale, ox, oy } = mapTransform();

  // draw each route once via seen set
  const seen = new Set();
  for (const sys of state.galaxy.systems) {
    for (const rid of sys.routes) {
      const key = [sys.id, rid].sort().join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      const other = state.galaxy.byId[rid];
      const a = starmapNodePos(sys);
      const b = starmapNodePos(other);
      const isRouteFromCur = sys.id === cur.id || other.id === cur.id;
      ctx.strokeStyle = isRouteFromCur ? 'rgba(122,255,212,0.4)' : 'rgba(90,120,190,0.25)';
      ctx.lineWidth = isRouteFromCur ? 1.6 : 1;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      // fuel cost label on routes out of the current system
      if (sys.id === cur.id) {
        const cost = jumpCost(state, other);
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const afford = state.ship.fuel >= cost;
        const locked = !isSystemUnlocked(other, dc);
        text(ctx, locked ? 'LOCKED' : `${cost.toFixed(0)} fuel`, mx, my - 5,
          { size: 10, color: locked ? '#5a4a6a' : afford ? '#7affd4' : '#ff8a7a', align: 'center' });
      }
    }
  }

  // system nodes
  for (const sys of state.galaxy.systems) {
    const p = starmapNodePos(sys);
    const unlocked = isSystemUnlocked(sys, dc);
    const visited = state.visited.has(sys.id);
    const isCur = sys.id === cur.id;
    const isSel = sys.id === sel;

    // glow
    if (unlocked) {
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 2.4);
      grad.addColorStop(0, hexA(sys.starColor, 0.4));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = unlocked ? sys.starColor : '#3a4258';
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = isCur ? '#ffffff' : isSel ? '#b8ffe8' : 'rgba(140,170,230,0.4)';
    ctx.lineWidth = isCur || isSel ? 2.5 : 1;
    ctx.stroke();

    if (!unlocked) drawLockIcon(ctx, p.x, p.y);
    if (visited && unlocked) {
      text(ctx, '✓', p.x + p.r + 8, p.y + 5, { size: 11, color: '#7affd4' });
    }

    text(ctx, sys.name, p.x, p.y + p.r + 15, {
      size: 11, color: unlocked ? '#dfe9ff' : '#4a5578', align: 'center',
      bold: isCur,
    });

    region(p.x - p.r - 6, p.y - p.r - 6, (p.r + 6) * 2, (p.r + 6) * 2, `sys:${sys.id}`);
  }

  // side panel
  drawStarmapPanel(ctx, state, sel, dc);

  if (state.message && state.message.t < state.message.ttl) {
    text(ctx, state.message.text, W / 2, H - 34, { size: 13, color: '#ffd98a', align: 'center' });
  }
  text(ctx, '[M]/[ESC] close · click system to inspect · ENTER jump to selected', 30, H - 14,
    { size: 10, color: 'rgba(122,144,180,0.6)' });
}

function drawStarmapPanel(ctx, state, selId, dc) {
  const px = W - 336;
  const py = 66;
  const pw = 306;
  const ph = H - 96;
  panel(ctx, px, py, pw, ph, 'rgba(6,10,22,0.88)', '#2a3d66');

  const sys = getSystem(state.galaxy, selId) || state.currentSystem;
  const cur = state.currentSystem;
  const isCur = sys.id === cur.id;
  const unlocked = isSystemUnlocked(sys, dc);
  const visited = state.visited.has(sys.id);
  const cost = isCur ? 0 : jumpCost(state, sys);
  const routed = isCur || cur.routes.includes(sys.id);

  text(ctx, sys.name.toUpperCase(), px + 14, py + 26, { size: 16, color: '#9adfff', bold: true });
  text(ctx, `Star: ${sys.starName}`, px + 14, py + 44, { size: 11, color: '#7a8db0' });

  // wrapped description + flavor so nothing crosses the panel's right edge
  let yy = py + 62;
  yy += drawWrapped(ctx, sys.starDesc, px + 14, yy, pw - 28,
    { size: 11, color: '#a8bce0' }) + 8;
  const flavor = sys.flavor.length > 110 ? `${sys.flavor.slice(0, 109)}…` : sys.flavor;
  yy += drawWrapped(ctx, flavor, px + 14, yy, pw - 28,
    { size: 10, color: '#5a7199' }) + 12;
  const row = (label, value, color = '#cfe0ff') => {
    text(ctx, label, px + 14, yy, { size: 10, color: '#7a8db0' });
    text(ctx, value, px + pw - 14, yy, { size: 11, color, align: 'right' });
    yy += 20;
  };

  row('STATUS', isCur ? 'CURRENT SYSTEM' : visited ? 'VISITED' : unlocked ? 'UNCHARTED' : 'LOCKED',
    isCur ? '#7affd4' : unlocked ? '#cfe0ff' : '#8a6a9a');
  row('ROUTE', routed ? 'DIRECT' : 'NO ROUTE', routed ? '#7affd4' : '#ff8a7a');
  row('JUMP COST', isCur ? '—' : unlocked ? `${cost.toFixed(1)} fuel` : '—',
    !unlocked ? '#8a6a9a' : state.ship.fuel >= cost ? '#ffd98a' : '#ff8a7a');
  if (!unlocked) row('REQUIREMENT', `${sys.unlockDiscoveries} discoveries`, '#b48cff');
  yy += 8;

  // JUMP button
  const canJump = !isCur && routed && unlocked && state.ship.fuel >= cost && !state.warp;
  const bw = pw - 28;
  const bh = 34;
  const by = Math.min(yy + 10, py + ph - bh - 14);
  ctx.fillStyle = canJump ? '#1d5a4a' : '#1a2238';
  ctx.fillRect(px + 14, by, bw, bh);
  ctx.strokeStyle = canJump ? '#7affd4' : '#3a4a6e';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(px + 14.5, by + 0.5, bw - 1, bh - 1);
  text(ctx, isCur ? 'YOU ARE HERE' : canJump ? `JUMP — ${cost.toFixed(0)} FUEL` : 'JUMP UNAVAILABLE',
    px + pw / 2, by + 22, { size: 13, color: canJump ? '#b8ffe8' : '#5a7199', align: 'center', bold: true });
  if (canJump) region(px + 14, by, bw, bh, `jump:${sys.id}`);

  text(ctx, '←/→/↑/↓ select · ENTER jump', px + 14, py + ph - 10, { size: 10, color: '#44557a' });
}

// ---------------------------------------------------------------------------
// DOCK screen
// ---------------------------------------------------------------------------

export function drawDock(ctx, state) {
  // dim the live scene behind the dock panel (main already drew it)
  ctx.fillStyle = 'rgba(3,6,14,0.55)';
  ctx.fillRect(0, 0, W, H);

  const st = state.currentSystem.station;
  const pw = 720;
  const ph = 540;
  const px = (W - pw) / 2;
  const py = (H - ph) / 2;
  panel(ctx, px, py, pw, ph, 'rgba(6,12,26,0.94)', '#3a5a8a');

  text(ctx, st ? st.name.toUpperCase() : 'DOCK', px + 24, py + 34, { size: 20, color: '#9adfff', bold: true });
  text(ctx, 'DOCKING BAY — SERVICES', px + 24, py + 52, { size: 10, color: '#5a7199' });

  const ship = state.ship;
  const mf = maxFuel(state);
  const fuelFrac = ship.fuel / mf;

  // left column: fuel + refuel + vitals
  const lx = px + 24;
  let yy = py + 84;
  text(ctx, 'FUEL', lx, yy, { size: 11, color: '#7a8db0' });
  bar(ctx, lx + 40, yy - 10, 200, 12, fuelFrac, fuelFrac < 0.25 ? '#ff6a5c' : '#5ad08a');
  text(ctx, `${Math.ceil(ship.fuel)} / ${Math.round(mf)}`, lx + 250, yy, { size: 11, color: '#cfe0ff' });
  yy += 34;

  const missing = Math.max(0, mf - ship.fuel);
  const refuelCost = Math.ceil(missing * FUEL.refuelCostPerUnit);
  const canRefuel = missing > 0.5 && state.credits >= refuelCost;
  drawButton(ctx, lx, yy, 220, 36, `REFUEL — ${refuelCost} CR`, canRefuel, 'refuel');
  yy += 52;

  text(ctx, `Credits: ${fmtCredits(state.credits)} CR`, lx, yy, { size: 13, color: '#ffd98a', bold: true });
  yy += 28;

  const mh = maxHull(state);
  const ms = maxShields(state);
  text(ctx, 'HULL', lx, yy, { size: 10, color: '#7a8db0' });
  bar(ctx, lx + 40, yy - 9, 160, 10, ship.hull / mh, ship.hull / mh < 0.3 ? '#ff5a5a' : '#5ad08a');
  text(ctx, `${Math.ceil(ship.hull)}/${mh}`, lx + 210, yy, { size: 10, color: '#cfe0ff' });
  yy += 26;
  text(ctx, 'SHD', lx, yy, { size: 10, color: '#7a8db0' });
  bar(ctx, lx + 40, yy - 9, 160, 10, ship.shields / ms, '#5ac8ff');
  text(ctx, `${Math.ceil(ship.shields)}/${ms}`, lx + 210, yy, { size: 10, color: '#cfe0ff' });

  // right column: upgrades — starts clearly below the fuel/refuel block and
  // every row (incl. the price button) stays inside the panel with >=12px
  // clearance from the panel's right edge.
  const ux = px + 330;
  const rowW = px + pw - 16 - ux; // row right edge = px + pw - 16
  let uy = py + 170;
  text(ctx, 'UPGRADES', ux, uy, { size: 12, color: '#9adfff', bold: true });
  uy += 24;

  for (const [key, def] of Object.entries(UPGRADES)) {
    const lvl = ship.upgrades[key] || 0;
    const maxed = lvl >= def.maxLevel;
    const price = Math.round(def.basePrice * Math.pow(1 + def.priceStep, lvl));
    const afford = !maxed && state.credits >= price;

    // row bg
    ctx.fillStyle = 'rgba(16,26,48,0.8)';
    ctx.fillRect(ux, uy - 10, rowW, 50);
    ctx.strokeStyle = 'rgba(60,90,140,0.4)';
    ctx.strokeRect(ux + 0.5, uy - 9.5, rowW - 1, 49);

    text(ctx, def.name, ux + 10, uy + 5, { size: 12, color: '#dfe9ff', bold: true });
    text(ctx, def.desc, ux + 10, uy + 21, { size: 9, color: '#7a8db0' });

    // price button: pinned to the row's right edge, well inside the panel
    const bw = 74;
    const bx = ux + rowW - 10 - bw;

    // level pips, right-aligned just left of the button
    for (let i = 0; i < def.maxLevel; i++) {
      ctx.fillStyle = i < lvl ? '#7affd4' : 'rgba(90,120,180,0.25)';
      ctx.fillRect(bx - 10 - (def.maxLevel - i) * 12, uy + 14, 8, 8);
    }

    const label = maxed ? 'MAX' : `${price} CR`;
    ctx.fillStyle = maxed ? '#1a2238' : afford ? '#1d4a3a' : '#2a2238';
    ctx.fillRect(bx, uy - 4, bw, 22);
    ctx.strokeStyle = maxed ? '#3a4a6e' : afford ? '#7affd4' : '#6a5a4a';
    ctx.strokeRect(bx + 0.5, uy - 3.5, bw - 1, 21);
    text(ctx, label, bx + bw / 2, uy + 12, { size: 10, color: maxed ? '#5a7199' : afford ? '#b8ffe8' : '#ffb08a', align: 'center' });
    if (!maxed) region(bx, uy - 4, bw, 22, `upgrade:${key}`);
    uy += 56;
  }

  // leave button
  const ly = py + ph - 52;
  drawButton(ctx, px + pw / 2 - 90, ly, 180, 34, 'LEAVE DOCK [E]', true, 'leave', '#2a3d66');

  if (state.message && state.message.t < state.message.ttl) {
    text(ctx, state.message.text, px + pw / 2, ly - 14, { size: 12, color: '#ffd98a', align: 'center' });
  }
}

function drawLockIcon(ctx, x, y) {
  ctx.save();
  ctx.translate(x, y - 2);
  ctx.strokeStyle = '#8a94b0';
  ctx.fillStyle = '#8a94b0';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, -3, 4, Math.PI, 0);
  ctx.stroke();
  ctx.fillRect(-5, -3, 10, 8);
  ctx.fillStyle = '#1a2238';
  ctx.beginPath();
  ctx.arc(0, 1, 1.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawButton(ctx, x, y, w, h, label, enabled, action, color = '#1d4a3a') {
  ctx.fillStyle = enabled ? color : '#1a2238';
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = enabled ? '#7affd4' : '#3a4a6e';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  text(ctx, label, x + w / 2, y + h / 2 + 4, {
    size: 12, color: enabled ? '#b8ffe8' : '#5a7199', align: 'center', bold: true,
  });
  if (enabled) region(x, y, w, h, action);
}

// ---------------------------------------------------------------------------
// TITLE / PAUSE / END screens
// ---------------------------------------------------------------------------

export function drawTitle(ctx, state) {
  drawBackground(ctx, state);
  ctx.fillStyle = 'rgba(3,6,14,0.55)';
  ctx.fillRect(0, 0, W, H);

  text(ctx, 'STARLIGHT', W / 2, 250, { size: 64, color: '#e8f4ff', align: 'center', bold: true });
  text(ctx, 'DRIFT', W / 2, 330, { size: 64, color: '#7affd4', align: 'center', bold: true });

  text(ctx, 'Six systems. One artifact. A fuel gauge that never forgives.',
    W / 2, 400, { size: 15, color: '#a8bce0', align: 'center' });
  text(ctx, 'Drift a survey ship through the dark — scan what you find,',
    W / 2, 428, { size: 13, color: '#7a8db0', align: 'center' });
  text(ctx, 'upgrade your hull, and reach the Precursor\'s Gate.',
    W / 2, 448, { size: 13, color: '#7a8db0', align: 'center' });

  const blink = Math.sin(state.time * 4) > -0.3;
  if (blink) {
    text(ctx, '— PRESS ENTER TO LAUNCH —', W / 2, 500, { size: 18, color: '#ffd98a', align: 'center', bold: true });
  }

  const controls = [
    'WASD / ARROWS — thrust (Newtonian drift)',
    'MOUSE CLICK — set autopilot waypoint',
    'E — scan nearby body / dock at station',
    'SPACE — fire at drones',
    'M — star map & jump',
    'ESC — pause      N — mute',
  ];
  controls.forEach((c, i) => {
    text(ctx, c, W / 2, 552 + i * 24, { size: 12, color: '#8fa3c8', align: 'center' });
  });

  drawButton(ctx, W / 2 - 110, 706, 220, 42, 'LAUNCH', true, 'start', '#1d4a3a');
}

export function drawPause(ctx, state) {
  ctx.fillStyle = 'rgba(3,6,14,0.72)';
  ctx.fillRect(0, 0, W, H);
  text(ctx, 'PAUSED', W / 2, 300, { size: 44, color: '#9adfff', align: 'center', bold: true });
  text(ctx, `${state.currentSystem.name} · ${fmtTime(state.time)} · ${state.discoveries.length} discoveries`,
    W / 2, 336, { size: 13, color: '#7a8db0', align: 'center' });
  drawButton(ctx, W / 2 - 110, 380, 220, 40, 'RESUME [ESC]', true, 'resume');
  drawButton(ctx, W / 2 - 110, 436, 220, 40, 'ABANDON RUN', true, 'restart');
  text(ctx, 'N — mute audio', W / 2, 520, { size: 11, color: '#5a7199', align: 'center' });
}

export function drawGameOver(ctx, state) {
  ctx.fillStyle = 'rgba(10,4,8,0.8)';
  ctx.fillRect(0, 0, W, H);
  text(ctx, 'SIGNAL LOST', W / 2, 280, { size: 52, color: '#ff6a5a', align: 'center', bold: true });
  text(ctx, state.gameOverReason || 'Hull integrity zero.',
    W / 2, 322, { size: 14, color: '#c8a0a0', align: 'center' });
  drawEndStats(ctx, state, 380);
  const blink = Math.sin(state.time * 4) > -0.3;
  if (blink) text(ctx, '— PRESS ENTER TO TRY AGAIN —', W / 2, 560, { size: 16, color: '#ffd98a', align: 'center', bold: true });
  drawButton(ctx, W / 2 - 110, 590, 220, 40, 'RETRY', true, 'restart');
}

export function drawVictory(ctx, state) {
  ctx.fillStyle = 'rgba(4,12,10,0.82)';
  ctx.fillRect(0, 0, W, H);
  text(ctx, 'THE GATE REMEMBERS', W / 2, 240, { size: 46, color: '#7affd4', align: 'center', bold: true });
  text(ctx, 'The Precursor Artifact hums in your hold, and every system on the chart is yours.',
    W / 2, 290, { size: 14, color: '#a8e8d8', align: 'center' });
  text(ctx, 'Somewhere out there, something older than the stars has noticed you back.',
    W / 2, 316, { size: 13, color: '#7a9a90', align: 'center' });
  drawEndStats(ctx, state, 380);
  const blink = Math.sin(state.time * 4) > -0.3;
  if (blink) text(ctx, '— PRESS ENTER FOR A NEW EXPEDITION —', W / 2, 560, { size: 15, color: '#ffd98a', align: 'center', bold: true });
  drawButton(ctx, W / 2 - 140, 590, 280, 40, 'NEW EXPEDITION', true, 'restart');
}

function drawEndStats(ctx, state, y) {
  const rows = [
    ['Mission time', fmtTime(state.time)],
    ['Systems visited', `${state.visited.size} / ${PROGRESSION.systemsToVisit}`],
    ['Discoveries', `${state.discoveries.length}`],
    ['Credits', `${fmtCredits(state.credits)} CR`],
    ['Drones destroyed', `${state.stats.kills}`],
  ];
  rows.forEach(([k, v], i) => {
    const yy = y + i * 26;
    text(ctx, k, W / 2 - 160, yy, { size: 13, color: '#7a8db0', align: 'right' });
    text(ctx, v, W / 2 + 160, yy, { size: 13, color: '#dfe9ff', align: 'left', bold: true });
  });
}
