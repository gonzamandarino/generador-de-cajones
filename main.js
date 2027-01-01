import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Brush, Evaluator, SUBTRACTION, INTERSECTION, ADDITION, computeMeshVolume } from 'three-bvh-csg';

// Axes (same as drawer.scad): X = width, Y = depth (front face at Y=0, grows toward +Y), Z = height.

// ---------------------------------------------------------------- parameters
const DEFAULTS = {
  width: 80, depth: 100, height: 40,
  wall: 2, bottom: 2, front_t: 4, lip: 2, divider: 0, join_w: 3, join_h: 1.6,
  handle_type: 'bar', handle_size: 30, handle_proj: 10,
  texture: 'ribs', tex_depth: 0.8, tex_pitch: 5,
  body_color: '#4a90d9', front_color: '#f2c14e', handle_color: '#222222', cab_color: '#c9ccd2',
  rail_n: 2, rail_w: 4,
  conn_type: 'both', conn_d: 8, conn_h: 3, conn_tol: 0.2, conn_stop: 3, conn_bump: 0.6, mod_x: 1, mod_z: 1,
  base_type: 'legs_taper', base_h: 30, base_inset: 5, leg_size: 14, base_color: '#7a5233',
  mode: 'cabinet', cols: 2, rows: 3, cab_wall: 3, gap: 1, clear: 0.4, back_t: 3, open: 30, bed: 256,
};
const P = { ...DEFAULTS };

const SIZE_CTRLS = [
  ['width', 'Width', 30, 300, 1], ['depth', 'Depth', 30, 300, 1], ['height', 'Height', 15, 150, 1],
  ['wall', 'Wall', 1, 6, 0.2], ['bottom', 'Bottom', 1, 6, 0.2], ['front_t', 'Front thickness', 2, 8, 0.2],
  ['lip', 'Front overhang', 0, 6, 0.5], ['divider', 'Inner divider (0 = none)', 0, 1, 1],
  ['join_w', 'Front slide-lock width', 2, 6, 0.5], ['join_h', 'Front slide-lock height (0 = glue)', 0, 2.5, 0.2],
];
const HANDLES = [
  ['none', 'None'], ['bar', 'Horizontal bar'], ['vbar', 'Vertical bar'], ['knob', 'Knob'],
  ['twin', 'Two knobs'], ['arch', 'Arch'], ['cup', 'Cup'], ['tab', 'Top tab'],
  ['finger', 'Round finger pull'], ['scoop', 'Top edge notch'], ['cord', 'Cord hole'],
];
const TEXTURES = [
  ['none', 'Smooth'], ['ribs', 'Vertical ribs'], ['hribs', 'Horizontal ribs'], ['grid', 'Grid'],
  ['dots', 'Dots'], ['diamonds', 'Diamonds'], ['hex', 'Hexagons'], ['diag', 'Diagonals'],
  ['waves', 'Waves'], ['bricks', 'Bricks'],
];

// ---------------------------------------------------------------- UI
const $ = (id) => document.getElementById(id);
const inputs = {};

function addSlider(parent, key, label, min, max, step) {
  const row = document.createElement('div');
  row.className = 'row';
  row.innerHTML = `<label><span>${label}</span></label>
    <input type="range" min="${min}" max="${max}" step="${step}">
    <input type="number" min="${min}" max="${max}" step="${step}">`;
  const [range, num] = row.querySelectorAll('input');
  const set = (v) => { range.value = v; num.value = v; };
  set(P[key]);
  const on = (e) => { const v = parseFloat(e.target.value); if (isNaN(v)) return; P[key] = v; set(v); schedule(); };
  range.addEventListener('input', on);
  num.addEventListener('change', on);
  inputs[key] = set;
  parent.appendChild(row);
}
SIZE_CTRLS.forEach((c) => addSlider($('sizes'), ...c));
[['cols', 'Columns', 1, 4, 1], ['rows', 'Rows (stacked drawers)', 1, 6, 1],
 ['cab_wall', 'Cabinet outer wall', 2, 8, 0.5], ['gap', 'Gap between fronts', 0.5, 4, 0.5],
 ['clear', 'Drawer clearance (per side)', 0.1, 1, 0.1], ['back_t', 'Back panel', 2, 8, 0.5],
 ['rail_n', 'Guide rails per drawer (0 = none)', 0, 3, 1], ['rail_w', 'Rail width', 2, 8, 0.5]]
  .forEach((c) => addSlider($('cab_sliders'), ...c));
const BASES = [
  ['none', 'No base'], ['plinth', 'Plinth (hollow frame)'], ['legs_round', 'Round legs'],
  ['legs_taper', 'Tapered round legs'], ['legs_square', 'Square legs'], ['legs_square_taper', 'Tapered square legs'],
];
const CONNS = [['none', 'No connection'], ['both', 'Tongue & groove: top/bottom and sides'], ['vertical', 'Top/bottom only'], ['sides', 'Sides only']];
addSlider($('mod_sliders'), 'conn_d', 'Tongue width', 5, 14, 0.5);
addSlider($('mod_sliders'), 'conn_h', 'Tongue height', 2, 5, 0.5);
addSlider($('mod_sliders'), 'conn_tol', 'Tongue/groove clearance', 0.1, 0.5, 0.05);
addSlider($('mod_sliders'), 'conn_stop', 'Rear stop (0 = none)', 0, 8, 1);
addSlider($('mod_sliders'), 'conn_bump', 'Locking bump (0 = none)', 0, 1.2, 0.1);
addSlider($('mod_sliders'), 'mod_x', 'Preview: modules side by side', 1, 4, 1);
addSlider($('mod_sliders'), 'mod_z', 'Preview: stacked modules', 1, 4, 1);
addSlider($('base_sliders'), 'base_h', 'Base height', 5, 80, 1);
addSlider($('base_sliders'), 'base_inset', 'Inset from edge', 0, 20, 1);
addSlider($('base_sliders'), 'leg_size', 'Leg thickness', 8, 30, 1);
addSlider($('handle_sliders'), 'handle_size', 'Handle size', 10, 120, 1);
addSlider($('handle_sliders'), 'handle_proj', 'Projection', 4, 30, 1);
addSlider($('tex_sliders'), 'tex_depth', 'Relief depth', 0.2, 1.5, 0.1);
addSlider($('tex_sliders'), 'tex_pitch', 'Spacing', 2, 15, 0.5);

function fillSelect(id, list, key) {
  const el = $(id);
  el.innerHTML = list.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  el.value = P[key];
  el.addEventListener('change', () => { P[key] = el.value; schedule(); });
}
// recommended size and projection for each handle [size, projection]
const HANDLE_DEFAULTS = {
  bar: [30, 10], vbar: [25, 10], knob: [20, 14], twin: [40, 12], arch: [30, 10],
  cup: [30, 12], tab: [30, 10], finger: [25, 10], scoop: [30, 10], cord: [30, 10],
};
function applyHandleDefaults() {
  const d = HANDLE_DEFAULTS[P.handle_type];
  if (d) { P.handle_size = d[0]; P.handle_proj = d[1]; inputs.handle_size(d[0]); inputs.handle_proj(d[1]); }
}
fillSelect('handle_type', HANDLES, 'handle_type');
$('handle_type').addEventListener('change', applyHandleDefaults);
fillSelect('texture', TEXTURES, 'texture');
fillSelect('base_type', BASES, 'base_type');
fillSelect('conn_type', CONNS, 'conn_type');
// ---------------------------------------------------------------- visual pickers
// The <select> elements stay hidden as "state"; each option is shown as a card with its picture.
const pickers = {};
// Each picker is a carousel: a horizontal strip that scrolls (arrows, drag or touch) and shows the chosen option on top.
function makePicker(selectId, list) {
  const sel = $(selectId); sel.style.display = 'none';
  const car = document.createElement('div'); car.className = 'carousel';
  const head = document.createElement('div'); head.className = 'car-head';
  const prev = document.createElement('button'); prev.type = 'button'; prev.className = 'car-btn'; prev.textContent = '‹'; prev.title = 'Previous';
  const next = document.createElement('button'); next.type = 'button'; next.className = 'car-btn'; next.textContent = '›'; next.title = 'Next';
  const title = document.createElement('div'); title.className = 'car-title';
  head.append(prev, title, next);
  const track = document.createElement('div'); track.className = 'car-track';
  car.append(head, track); sel.after(car);

  const tiles = {}, labels = {}, order = list.map(([v]) => v);
  let dragged = false;
  for (const [v, l] of list) {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'tile'; b.title = l; labels[v] = l;
    const th = document.createElement('div'); th.className = 'thumb';
    const s = document.createElement('span'); s.textContent = l;
    b.append(th, s);
    b.onclick = () => { if (dragged) return; sel.value = v; sel.dispatchEvent(new Event('change')); };
    track.append(b); tiles[v] = { b, th };
  }
  const step = () => (tiles[order[0]].b.offsetWidth + 8) * 2;                  // arrows advance two cards at a time
  const updateArrows = () => {
    prev.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= track.scrollWidth - track.clientWidth - 1;
  };
  prev.onclick = () => track.scrollBy({ left: -step(), behavior: 'smooth' });
  next.onclick = () => track.scrollBy({ left: step(), behavior: 'smooth' });
  track.addEventListener('scroll', updateArrows, { passive: true });
  // drag with the mouse
  let down = null;
  track.addEventListener('pointerdown', (e) => { if (e.pointerType === 'mouse') down = { x: e.clientX, left: track.scrollLeft }; dragged = false; });
  addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - down.x;
    if (Math.abs(dx) > 5) { dragged = true; track.classList.add('dragging'); track.scrollLeft = down.left - dx; }
  });
  addEventListener('pointerup', () => { if (down) { down = null; track.classList.remove('dragging'); setTimeout(() => { dragged = false; }, 0); } });

  const center = (v, smooth) => {
    const t = tiles[v].b;
    track.scrollTo({ left: t.offsetLeft - (track.clientWidth - t.offsetWidth) / 2, behavior: smooth ? 'smooth' : 'auto' });
  };
  const refresh = (smooth = true) => {
    for (const v in tiles) tiles[v].b.classList.toggle('sel', v === sel.value);
    title.innerHTML = `${labels[sel.value] ?? ''} <em>${order.indexOf(sel.value) + 1}/${order.length}</em>`;
    if (track.clientWidth) center(sel.value, smooth);
    updateArrows();
  };
  sel.addEventListener('change', () => refresh(true)); refresh(false);
  requestAnimationFrame(() => refresh(false));                                  // once measurements exist
  return (pickers[selectId] = { tiles, refresh });
}
makePicker('handle_type', HANDLES);
makePicker('texture', TEXTURES);
makePicker('conn_type', CONNS);
makePicker('base_type', BASES);

// module connection icons (the tongue in the accent color)
const ICON_BLOCK = 'fill="#3a4250" stroke="#8b94a3" stroke-width="1.2"', ICON_TONGUE = 'fill="#ffb703" stroke="#ffb703" stroke-width="1" stroke-linejoin="round"';
const rect = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="2" ${ICON_BLOCK}/>`;
const tongue = (pts) => `<polygon points="${pts}" ${ICON_TONGUE}/>`;
const CONN_ICONS = {
  none: rect(8, 6, 38, 28) + rect(54, 6, 38, 28) + rect(8, 42, 38, 28) + rect(54, 42, 38, 28)
    + '<path d="M44 38 l12 0" stroke="#8b94a3" stroke-width="2" stroke-dasharray="3 3"/>',
  vertical: rect(14, 8, 72, 28) + rect(14, 40, 72, 28) + tongue('36,40 64,40 57,31 43,31'),
  sides: rect(6, 14, 42, 46) + rect(52, 14, 42, 46) + tongue('47,24 47,50 59,44 59,30'),
  both: rect(6, 6, 42, 28) + rect(52, 6, 42, 28) + rect(6, 40, 42, 28) + rect(52, 40, 42, 28)
    + tongue('18,41 36,41 31,33 23,33') + tongue('64,41 82,41 77,33 69,33')
    + tongue('47,12 47,28 56,25 56,15') + tongue('47,46 47,62 56,59 56,49'),
};
for (const [v, t] of Object.entries(pickers.conn_type.tiles))
  t.th.innerHTML = `<svg viewBox="0 0 100 75" xmlns="http://www.w3.org/2000/svg">${CONN_ICONS[v]}</svg>`;

const COLOR_KEYS = ['cab_color', 'base_color', 'body_color', 'front_color', 'handle_color'];
for (const k of COLOR_KEYS) {
  $(k).value = P[k];
  $(k).addEventListener('input', () => { P[k] = $(k).value; applyColors(); });
}
$('explode').addEventListener('input', () => { $('v_explode').textContent = $('explode').value; layoutExplode(); });
$('open').addEventListener('input', () => { $('v_open').textContent = $('open').value; P.open = +$('open').value; layoutExplode(); });
$('bed').addEventListener('change', () => { P.bed = +$('bed').value; schedule(); });
function applyMode() {
  const cab = P.mode === 'cabinet';
  $('cab_section').style.display = cab ? '' : 'none';
  $('open_row').style.display = cab ? '' : 'none';
  $('ex_cab').style.display = cab ? '' : 'none';
  $('ex_base').style.display = cab && P.base_type !== 'none' ? '' : 'none';
  $('mode').value = P.mode;
}
$('mode').addEventListener('change', () => { P.mode = $('mode').value; applyMode(); needFrame = true; schedule(); });
applyMode();

function syncUI() {
  for (const k in inputs) inputs[k](P[k]);
  $('handle_type').value = P.handle_type; $('texture').value = P.texture; $('base_type').value = P.base_type; $('conn_type').value = P.conn_type;
  for (const k in pickers) pickers[k].refresh();
  for (const k of COLOR_KEYS) $(k).value = P[k];
  applyMode();
}
$('reset').onclick = () => { Object.assign(P, DEFAULTS); syncUI(); schedule(); applyColors(); };
$('random').onclick = () => {
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  const hue = () => '#' + new THREE.Color().setHSL(Math.random(), 0.55 + Math.random() * 0.3, 0.45 + Math.random() * 0.15).getHexString();
  P.handle_type = pick(HANDLES)[0]; P.texture = pick(TEXTURES)[0];
  { const d = HANDLE_DEFAULTS[P.handle_type]; if (d) { P.handle_size = d[0]; P.handle_proj = d[1]; } }
  P.body_color = hue(); P.front_color = hue(); P.handle_color = hue(); P.cab_color = hue();
  syncUI(); schedule(); applyColors();
};

// ---------------------------------------------------------------- escena
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x14171c);
const camera = new THREE.PerspectiveCamera(40, 1, 1, 2000);
camera.up.set(0, 0, 1);
camera.position.set(-170, -190, 150);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.1));
const dl = new THREE.DirectionalLight(0xffffff, 1.6);
dl.position.set(-120, -200, 250); scene.add(dl);
const dl2 = new THREE.DirectionalLight(0xffffff, 0.5);
dl2.position.set(200, 150, 80); scene.add(dl2);
const grid = new THREE.GridHelper(400, 40, 0x3a4250, 0x262b34);
grid.rotation.x = Math.PI / 2; scene.add(grid);

const mats = {
  body: new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }),
  front: new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 }),
  handle: new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 }),
  cabinet: new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.05 }),
  base: new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.05 }),
};
function applyColors() {
  mats.base.color.set(P.base_color); mats.cabinet.color.set(P.cab_color); mats.body.color.set(P.body_color); mats.front.color.set(P.front_color); mats.handle.color.set(P.handle_color);
  if (thumbState) scheduleThumbs();    // thumbnails use the current colors
}
var thumbState = null;               // var: it is read before the module finishes loading
applyColors();
const group = new THREE.Group(); scene.add(group);
const meshes = { body: null, front: null, handle: null };

function resize() {
  const v = $('view'); const w = v.clientWidth, h = v.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();

// ---------------------------------------------------------------- geometry helpers
const EPS = 0.01;
const ni = (g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
const merge = (gs) => mergeGeometries(gs.map(ni), false);

// box with minimum corner at (x,y,z)
function box(x, y, z, w, d, h) {
  const g = new THREE.BoxGeometry(w, d, h);
  g.translate(x + w / 2, y + d / 2, z + h / 2);
  return g;
}
// cylinder along Y, from y0 to y0+len, centered at (cx, cz)
function cylY(cx, cz, y0, len, r1, r2 = r1, seg = 32, rotY = 0) {
  // CylinderGeometry(radiusTop(+Y), radiusBottom(-Y))
  const g = new THREE.CylinderGeometry(r2, r1, len, seg);
  if (rotY) g.rotateY(rotY);
  g.translate(cx, y0 + len / 2, cz);
  return g;
}
// 2D polygon (x,z) extruded along Y, covering y ∈ [y0, y0+len]
function polyY(pts, y0, len) {
  const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
  g.rotateX(Math.PI / 2);       // shape.y -> z, extrusion toward -Y
  g.translate(0, y0 + len, 0);  // now y ∈ [y0, y0+len]
  return g;
}
// 2D polygon (x,y) extruded along Z, covering z ∈ [z0, z0+len]
function polyZ(pts, z0, len) {
  const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth: len, bevelEnabled: false });
  g.translate(0, 0, z0);
  return g;
}
// Sutherland–Hodgman clipping of a polygon against a rectangle
function clipRect(poly, x0, z0, x1, z1) {
  const edges = [
    [(p) => p[0] >= x0, (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + t * (b[1] - a[1])]; }],
    [(p) => p[0] <= x1, (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + t * (b[1] - a[1])]; }],
    [(p) => p[1] >= z0, (a, b) => { const t = (z0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), z0]; }],
    [(p) => p[1] <= z1, (a, b) => { const t = (z1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), z1]; }],
  ];
  let out = poly;
  for (const [inside, inter] of edges) {
    const inp = out; out = [];
    for (let i = 0; i < inp.length; i++) {
      const a = inp[i], b = inp[(i + 1) % inp.length];
      if (inside(b)) { if (!inside(a)) out.push(inter(a, b)); out.push(b); }
      else if (inside(a)) out.push(inter(a, b));
    }
    if (!out.length) break;
  }
  return out;
}

const evaluator = new Evaluator();
evaluator.attributes = ['position', 'normal'];
evaluator.useGroups = false;
const brush = (g) => { const b = new Brush(ni(g)); b.updateMatrixWorld(); return b; };
function csg(a, b, op) { return evaluator.evaluate(a, b, op, new Brush()); }
function subtractAll(base, cutters) {
  let r = brush(base);
  for (const c of cutters) r = csg(r, brush(c), SUBTRACTION);
  return r.geometry;
}

// ---------------------------------------------------------------- rails
// Two or more "ribs" on the floor of each cabinet opening, which fit into grooves under the drawer.
// They guide the drawer sideways and support it on a minimal surface (less friction).
function railGrooveDepth() {
  return Math.max(0, Math.min(1.2, P.bottom - 0.8));   // leaves at least 0.8 mm of floor in the drawer
}
// X positions of the rails, relative to the drawer origin (front corner)
function railCenters() {
  const ow = P.width - 2 * P.lip + 2 * P.clear;
  const start = P.lip - P.clear;
  const c = [];
  for (let k = 0; k < P.rail_n; k++) c.push(start + (ow * (k + 1)) / (P.rail_n + 1));
  return c;
}

// ---------------------------------------------------------------- parts
// ---- front <-> body slide-lock: two dovetail rails on the body slide into matching slots in the back of the front.
// The front slides down from the top until the slot ends; a small bump clicks into a dimple to hold it. No glue needed.
const JOIN_TOL = 0.2, JOIN_BUMP = 0.4;
function joinParams() {
  const { front_t, lip, width, height, wall, depth } = P, wb = P.join_w;
  const rh = Math.min(P.join_h, front_t - 1.6);                 // rail height (leaves a skin on the front face)
  const pw = wb + 3;                                            // width of the pillar that carries each rail
  const xs = [lip + pw / 2, width - lip - pw / 2];              // rail centers (left, right)
  const M = wb / 2 + rh + 2 * JOIN_TOL;                         // half-width of the slot at its widest
  const bd = depth - front_t, bh = height - 2 * lip;
  if (P.join_h <= 0 || rh < 0.8 || xs[0] - M < 0.6 || xs[1] - xs[0] < 2 * M + 2 || bd < wall + 14 || bh < 12) return null;
  const bH = Math.max(0, Math.min(JOIN_BUMP, front_t - rh - JOIN_TOL - 1.0));
  return { wb, rh, pw, xs, M, m: wb / 2 + JOIN_TOL, bH, ph: Math.min(8, bd - wall - 2), z0: lip, len: bh, zb: lip + 5 };
}
// dovetail rail profile (x,y): narrow at the body face (y = front_t), wider at the tip (45° flanks)
function railProfile(xc, jp) {
  const y = P.front_t, h = jp.wb / 2;
  return [[xc - h, y + 0.3], [xc + h, y + 0.3], [xc + h, y], [xc + h + jp.rh, y - jp.rh], [xc - h - jp.rh, y - jp.rh], [xc - h, y]];
}
function bumpSpheres(jp) {
  if (jp.bH < 0.2) return null;
  const c = 1.0, R = (c * c + jp.bH * jp.bH) / (2 * jp.bH), R2 = R + 0.1;
  return { R, R2, yTip: P.front_t - jp.rh, yCeil: P.front_t - jp.rh - JOIN_TOL };
}
const sphereAt = (r, x, y, z) => { const g = new THREE.SphereGeometry(r, 28, 18); g.translate(x, y, z); return g; };

function buildBody() {
  const { width, depth, height, wall, bottom, front_t, lip } = P;
  const bw = width - 2 * lip, bh = height - 2 * lip, bd = depth - front_t;
  const x0 = lip, z0 = lip, y0 = front_t;
  const iw = bw - 2 * wall, wh = bh - bottom;
  // grooves on the underside where the cabinet rails fit
  const useRails = P.mode === 'cabinet' && P.rail_n > 0;
  const gd = railGrooveDepth();
  let floor = box(x0, y0, z0, bw, bd, bottom);
  if (useRails && gd > 0) {
    const gw = P.rail_w + 2 * P.clear;
    const grooves = railCenters().map((xc) => box(xc - gw / 2, y0 - 1, z0 - 1, gw, bd + 2, 1 + gd));
    floor = subtractAll(floor, [merge(grooves)]);
  }
  const parts = [
    floor,                                                   // bottom
    box(x0, y0, z0 + bottom, wall, bd, wh),                  // left wall
    box(x0 + bw - wall, y0, z0 + bottom, wall, bd, wh),      // right wall
    box(x0 + wall, y0 + bd - wall, z0 + bottom, iw, wall, wh), // back wall
  ];
  if (P.divider >= 1) parts.push(box(width / 2 - wall / 2, y0, z0 + bottom, wall, bd - wall, wh * 0.95));
  const jp = joinParams();
  if (jp) {
    const sp = bumpSpheres(jp);
    jp.xs.forEach((xc, i) => {
      const px = i === 0 ? x0 : x0 + bw - jp.pw;
      parts.push(box(px, y0, z0 + bottom, jp.pw, jp.ph, wh));                 // pillar on the inside of each wall
      parts.push(polyZ(railProfile(xc, jp), z0, bh));                          // dovetail rail
      if (sp) parts.push(sphereAt(sp.R, xc, sp.yTip - jp.bH + sp.R, jp.zb));   // locking bump
    });
  }
  return merge(parts);
}

function textureCutters() {
  const { width: W, height: H, tex_depth: d, tex_pitch: p, texture: t } = P;
  const g = p / 2, m = 3, cs = [];
  const x1 = W - m, z1 = H - m;
  const X = (x, w) => (a) => a; // (reserved)
  if (t === 'ribs')
    for (let x = m; x <= x1 - g; x += p) cs.push(box(x, -EPS, m, g, d + EPS, H - 2 * m));
  else if (t === 'hribs')
    for (let z = m; z <= z1 - g; z += p) cs.push(box(m, -EPS, z, W - 2 * m, d + EPS, g));
  else if (t === 'grid') {
    const gw = g * 0.5, A = [], B = [];
    const zs = []; for (let z = m; z <= z1 - gw; z += p) zs.push(z);
    for (const z of zs) A.push(box(m, -EPS, z, W - 2 * m, d + EPS, gw));
    for (let x = m; x <= x1 - gw; x += p)
      for (let i = 0; i < zs.length - 1; i++) B.push(box(x, -EPS, zs[i] + gw, gw, d + EPS, zs[i + 1] - zs[i] - gw));
    if (A.length) cs.push(merge(A)); if (B.length) cs.push(merge(B));
    return cs;
  }
  else if (t === 'dots')
    for (let x = m + g; x <= x1 - g; x += p) for (let z = m + g; z <= z1 - g; z += p)
      cs.push(cylY(x, z, -EPS, d + EPS, g / 2, g / 2, 20));
  else if (t === 'diamonds')
    for (let x = m + g; x <= x1 - g; x += p) for (let z = m + g; z <= z1 - g; z += p)
      cs.push(cylY(x, z, -EPS, d + EPS, g * 0.75, g * 0.75, 4));
  else if (t === 'hex') {
    const rowH = p * 0.87;
    for (let j = 0; ; j++) {
      const z = m + g + j * rowH; if (z > z1 - g) break;
      for (let x = m + g + (j % 2) * p / 2; x <= x1 - g; x += p)
        cs.push(cylY(x, z, -EPS, d + EPS, p * 0.4, p * 0.4, 6));
    }
  }
  else if (t === 'diag') {
    for (let k = -H; k <= W; k += p) {
      const poly = clipRect([[k, 0], [k + g * 1.4, 0], [k + g * 1.4 + H, H], [k + H, H]], m, m, x1, z1);
      if (poly.length >= 3) cs.push(polyY(poly, -EPS, d + EPS));
    }
  }
  else if (t === 'waves') {
    const amp = Math.min(g, p * 0.35), th = g * 0.6, per = p * 4, step = 1;
    for (let z0 = m + amp + th; z0 <= z1 - amp - th; z0 += p) {
      const top = [], bot = [];
      for (let x = m; x <= x1 + 1e-6; x += step) {
        const zz = z0 + amp * Math.sin((x * 2 * Math.PI) / per);
        top.push([x, zz + th]); bot.push([x, zz]);
      }
      cs.push(polyY([...bot, ...top.reverse()], -EPS, d + EPS));
    }
  }
  else if (t === 'bricks') {
    const bh = p, bw = p * 2.5, jt = g * 0.4;
    const rows = Math.floor((H - 2 * m) / bh);
    const A = [], B = [];
    for (let j = 0; j <= rows; j++) { const z = m + j * bh; if (z + jt <= z1 + 1e-6) A.push(box(m, -EPS, z, W - 2 * m, d + EPS, jt)); }
    for (let j = 0; j < rows; j++)
      for (let x = m + (j % 2) * bw / 2; x <= x1 - jt; x += bw)
        B.push(box(x, -EPS, m + j * bh + jt, jt, d + EPS, bh - jt));
    if (A.length) cs.push(merge(A)); if (B.length) cs.push(merge(B));
    return cs;
  }
  return cs.length ? [merge(cs)] : [];
}

function buildFront() {
  const { width, height, front_t, handle_type: h, handle_size: hs } = P;
  const cx = width / 2, cz = height / 2;
  const cut = P.texture === 'none' ? [] : textureCutters();
  if (h === 'finger') cut.push(cylY(cx, cz, -EPS, front_t * 0.7 + EPS, hs / 2, hs / 2, 48));
  if (h === 'cord') cut.push(cylY(cx, cz, -1, front_t + 2, 3, 3, 24));
  if (h === 'scoop') cut.push(cylY(cx, height, -1, front_t + 2, hs / 2, hs / 2, 48));
  const jp = joinParams();
  if (jp) {
    const sp = bumpSpheres(jp), yb = front_t, yd = front_t - jp.rh - JOIN_TOL;
    for (const xc of jp.xs) {
      // slot: narrow mouth at the back face, widening 45° toward the front; open at the top, closed near the bottom
      cut.push(polyZ([[xc - jp.m, yb + 1], [xc + jp.m, yb + 1], [xc + jp.m, yb], [xc + jp.M, yd], [xc - jp.M, yd], [xc - jp.m, yb]], jp.z0 - JOIN_TOL, height + 1 - (jp.z0 - JOIN_TOL)));
      if (sp) cut.push(sphereAt(sp.R2, xc, yd - jp.bH + sp.R2, jp.zb));        // dimple for the bump
    }
  }
  return subtractAll(box(0, 0, 0, width, front_t, height), cut);
}

// knob with a rounded head: flat base against the front, no overhangs
function knobGeo(cx, cz, diameter, height) {
  const r = diameter / 2, dome = Math.min(r * 0.8, height * 0.6);
  const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(r, 0)];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(r * Math.cos(a), height - dome + dome * Math.sin(a)));
  }
  const g = new THREE.LatheGeometry(pts, 40);   // Y axis, base at y=0, tip at y=height
  g.rotateX(Math.PI);                            // the tip points toward -Y
  g.translate(cx, 0, cz);
  return ni(g);
}

function buildHandle() {
  const { width, height, handle_type: h, handle_size: hs, handle_proj: pr } = P;
  const cx = width / 2, cz = height / 2;
  if (h === 'bar' || h === 'vbar') {
    // round bar on two round posts
    const rb = 3.5, rp = 3;
    const len = Math.min(hs, (h === 'bar' ? width : height) - 8);
    const bar = new THREE.CylinderGeometry(rb, rb, len, 32);          // Y axis
    bar.rotateZ(h === 'bar' ? Math.PI / 2 : 0);                       // horizontal (X) or vertical (Z)
    if (h === 'vbar') bar.rotateX(Math.PI / 2);
    bar.translate(cx, -pr + rb, cz);
    let acc = brush(bar);
    for (const s of [-1, 1]) {
      const off = s * (len / 2 - rp - 1);
      const post = cylY(h === 'bar' ? cx + off : cx, h === 'bar' ? cz : cz + off, -pr + rb, pr - rb, rp, rp, 24);
      acc = csg(acc, brush(post), ADDITION);
    }
    return acc.geometry;
  }
  if (h === 'knob') return knobGeo(cx, cz, hs, pr);
  if (h === 'twin') {
    const kd = Math.min(16, hs * 0.45);
    return merge([-1, 1].map((s) => knobGeo(cx + (s * hs) / 2, cz, kd, pr)));
  }
  if (h === 'arch') {
    const R = hs / 2, r = 3;
    const g = new THREE.TorusGeometry(R, r, 16, 48, Math.PI);
    g.rotateZ(Math.PI);                 // the arch goes toward -Y
    g.scale(1, Math.max(0.2, (pr - r) / R), 1);
    g.translate(cx, 0, cz);
    return ni(g);
  }
  if (h === 'cup') {
    const R = pr, len = hs, wt = 2.5;
    const cylX = (r, l, x0) => { const g = new THREE.CylinderGeometry(r, r, l, 48); g.rotateZ(Math.PI / 2); g.translate(x0 + l / 2, 0, 0); return g; };
    const outer = brush(cylX(R, len, 0));
    const quad = brush(box(-1, -R, -R, len + 2, R, R));
    const inner = brush(cylX(R - wt, len - 2 * wt, wt));
    const shell = csg(csg(outer, quad, INTERSECTION), inner, SUBTRACTION).geometry;
    shell.translate(cx - len / 2, 0, cz);
    return shell;
  }
  if (h === 'tab') {
    const H = height, w = Math.min(hs, width - 6);
    const s = new THREE.Shape([[0, H - 6], [-pr, H - 3], [-pr, H], [0, H]].map(([y, z]) => new THREE.Vector2(-z, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
    g.rotateY(Math.PI / 2);             // shape.x -> -z', extrusion -> +x
    g.translate(cx - w / 2, 0, 0);
    return ni(g);
  }
  return null; // none / finger / scoop / cord: no added part
}

// ---------------------------------------------------------------- rebuild
let timer = null, building = false, again = false;
function schedule() { clearTimeout(timer); $('busy').classList.add('on'); timer = setTimeout(rebuild, 120); }

function rebuild() {
  if (building) { again = true; return; }
  building = true;
  try {
    const t0 = performance.now();
    const cab = P.mode === 'cabinet';
    const geos = { body: buildBody(), front: buildFront(), handle: buildHandle(), cabinet: cab ? buildCabinet() : null, base: buildBase() };
    for (const k of ['body', 'front', 'handle', 'cabinet', 'base']) {
      if (meshes[k]) { meshes[k].geometry.dispose(); meshes[k] = null; }
      const g = geos[k]; if (!g) continue;
      g.computeVertexNormals();
      meshes[k] = new THREE.Mesh(g, mats[k]);   // "master" piece: not drawn, used for export
    }
    buildScene();
    const ms = Math.round(performance.now() - t0);
    const d = cabDims();
    $('info').textContent = cab
      ? `Cabinet ${d.W.toFixed(0)} × ${d.D.toFixed(0)} × ${d.H.toFixed(0)} mm · ${P.cols * P.rows} drawers · ${ms} ms` + (Math.max(d.W, d.D, d.H) > P.bed ? '  ⚠ does not fit the ' + P.bed + ' mm bed' : '')
      : `Drawer ${P.width} × ${P.depth} × ${P.height} mm · ${ms} ms`;
    if (needFrame) frame();
  } catch (e) {
    console.error(e); $('info').textContent = 'Error: ' + e.message;
  }
  building = false; $('busy').classList.remove('on');
  if (again) { again = false; schedule(); }
}

// ---- cabinet: dimensions derived from the drawer
function cabDims() {
  const px = P.width + P.gap, pz = P.height + P.gap;
  const slack = 1;
  return {
    px, pz,
    W: 2 * P.cab_wall + P.cols * px,
    H: 2 * P.cab_wall + P.rows * pz,
    D: (P.depth - P.front_t) + slack + P.back_t,
    ow: P.width - 2 * P.lip + 2 * P.clear,    // opening per drawer
    oh: P.height - 2 * P.lip + 2 * P.clear,
  };
}
const CAB_Y = () => P.front_t + 0.2;   // the cabinet face sits right behind the fronts

function buildCabinet() {
  const d = cabDims();
  const block = box(0, 0, 0, d.W, d.D, d.H);
  const holes = [];
  for (let i = 0; i < P.cols; i++) for (let j = 0; j < P.rows; j++) {
    const ox = P.cab_wall + i * d.px + P.gap / 2 + P.lip - P.clear;
    const oz = P.cab_wall + j * d.pz + P.gap / 2 + P.lip - P.clear;
    holes.push(box(ox, -EPS, oz, d.ow, d.D - P.back_t + EPS, d.oh));
  }
  let cabGeo = subtractAll(block, [merge(holes)]);
  if (P.rail_n > 0) {
    const rh = P.clear + railGrooveDepth();          // the rail supports the drawer: height = clearance + groove depth
    const rails = [];
    for (let i = 0; i < P.cols; i++) for (let j = 0; j < P.rows; j++) {
      const oz = P.cab_wall + j * d.pz + P.gap / 2 + P.lip - P.clear;
      const ox0 = P.cab_wall + i * d.px + P.gap / 2;
      for (const xc of railCenters()) rails.push(box(ox0 + xc - P.rail_w / 2, 0, oz - 0.5, P.rail_w, d.D - P.back_t, rh + 0.5));
    }
    cabGeo = csg(brush(cabGeo), brush(merge(rails)), ADDITION).geometry;
  }
  // modular connectors: tongues on top and right, grooves on bottom and left.
  // All modules are identical, so any cabinet fits on top of / next to another one.
  const c = connectors(d);
  if (c) {
    cabGeo = csg(brush(cabGeo), brush(merge(c.sockets)), SUBTRACTION).geometry;
    if (c.dimples.length) cabGeo = csg(brush(cabGeo), brush(merge(c.dimples)), SUBTRACTION).geometry;
    cabGeo = csg(brush(cabGeo), brush(merge(c.pegs)), ADDITION).geometry;
    if (c.bumps.length) cabGeo = csg(brush(cabGeo), brush(merge(c.bumps)), ADDITION).geometry;
  }
  return cabGeo;
}

// wall thickness available for the grooves (top/bottom/sides)
const plateT = () => P.cab_wall + P.gap / 2 + P.lip - P.clear;
const connH = () => Math.max(0, Math.min(P.conn_h, plateT() - 1.4));
function connectors(d) {
  const kind = P.conn_type;
  const h = connH();
  if (kind === 'none' || h < 1) return null;
  // Tongue and groove: trapezoidal tongues (top and right) and matching grooves with clearance (bottom and left).
  // They run front to back, i.e. along the print axis: no supports and no overhangs.
  // The new module slides in from the BACK; the groove ends closed `conn_stop` mm from the end and acts as a stop.
  const bw = P.conn_d, tol = P.conn_tol, EMB = 0.3, depth = h + 0.4;
  const tw = Math.max(1.5, bw - 1.6 * h);                      // tip width (flanks at ~39°, self-centering)
  const stop = P.conn_stop;
  const tLen = d.D - stop;                                      // tongue length (from y=0 to y=D-stop)
  const tongues = [], grooves = [];
  const gLen = stop > 0 ? tLen + 1 : d.D + 2;                   // no stop: through groove
  // (x,z) polygon of a tongue with its base at `base` toward `dir`; (cx, cz) is the center in the face plane
  const tri = (cx, cz, face, axis, dir, grow, emb) => {
    // axis 'z': tongue on a horizontal face at z=face; axis 'x': on a vertical face at x=face. `grow` enlarges by the clearance
    const b = bw / 2 + grow, t = tw / 2 + grow, hh = (grow ? depth : h);
    const a0 = face - dir * emb, a1 = face + dir * hh;          // from base to tip (with `emb` sunk into the body)
    return axis === 'z'
      ? [[cx - b, a0], [cx + b, a0], [cx + t, a1], [cx - t, a1]]
      : [[a0, cz - b], [a0, cz + b], [a1, cz + t], [a1, cz - t]];
  };
  if (kind === 'both' || kind === 'vertical') {
    for (let i = 0; i < P.cols; i++) {
      const cx = P.cab_wall + i * d.px + d.px / 2;
      tongues.push(polyY(tri(cx, 0, d.H, 'z', 1, 0, EMB), 0, tLen));
      grooves.push(polyY(tri(cx, 0, 0, 'z', 1, tol, EPS), -1, gLen));
    }
  }
  if (kind === 'both' || kind === 'sides') {
    for (let j = 0; j < P.rows; j++) {
      const cz = P.cab_wall + j * d.pz + d.pz / 2;
      tongues.push(polyY(tri(0, cz, d.W, 'x', 1, 0, EMB), 0, tLen));
      grooves.push(polyY(tri(0, cz, 0, 'x', 1, tol, EPS), -1, gLen));
    }
  }
  // Locking bump: a small dome on each tongue, near its end, that drops into a dimple in the groove ceiling
  // just as the module reaches the stop. It clicks in and keeps the module from sliding back.
  const bumps = [], dimples = [];
  const bH = Math.max(0, Math.min(P.conn_bump, plateT() - 0.8 - depth - 0.2));   // keep wall above the dimple
  if (bH >= 0.2) {
    const c = Math.max(0.5, Math.min(1.4, tw / 2 - 0.2));                        // radius of the bump base
    const R = (c * c + bH * bH) / (2 * bH);                                      // sphere giving that base and height
    const dd = bH + 0.2, R2 = R + 0.1;                                           // dimple: slightly deeper and wider
    const yb = Math.max(c + 1, tLen - 7);
    const sph = (r, x, y, z) => { const g = new THREE.SphereGeometry(r, 28, 18); g.translate(x, y, z); return g; };
    if (kind === 'both' || kind === 'vertical') for (let i = 0; i < P.cols; i++) {
      const cx = P.cab_wall + i * d.px + d.px / 2;
      bumps.push(sph(R, cx, yb, d.H + h + bH - R));
      dimples.push(sph(R2, cx, yb, depth + dd - R2));
    }
    if (kind === 'both' || kind === 'sides') for (let j = 0; j < P.rows; j++) {
      const cz = P.cab_wall + j * d.pz + d.pz / 2;
      bumps.push(sph(R, d.W + h + bH - R, yb, cz));
      dimples.push(sph(R2, depth + dd - R2, yb, cz));
    }
  }
  return tongues.length ? { pegs: tongues, sockets: grooves, bumps, dimples } : null;
}

// ---- base: plinth (hollow frame) or legs joined by a top frame.
// Printed separately and glued/screwed under the cabinet. Coordinates: X/Y same as the cabinet, Z from 0 (floor) to base_h (top face).
function buildBase() {
  if (P.mode !== 'cabinet' || P.base_type === 'none') return null;
  const d = cabDims();
  const h = P.base_h, ins = Math.min(P.base_inset, d.W / 4, d.D / 4);
  const x0 = ins, y0 = ins, w = d.W - 2 * ins, dd = d.D - 2 * ins;
  const rw = Math.min(6, w / 3, dd / 3);                       // frame width
  const frame = (z, ht) => merge([
    box(x0, y0, z, w, rw, ht), box(x0, y0 + dd - rw, z, w, rw, ht),
    box(x0, y0 + rw, z, rw, dd - 2 * rw, ht), box(x0 + w - rw, y0 + rw, z, rw, dd - 2 * rw, ht),
  ]);
  if (P.base_type === 'plinth') return frame(0, h);
  const rh = Math.min(5, h / 2);                               // top frame height
  const ls = Math.min(P.leg_size, w / 3, dd / 3);
  let acc = brush(frame(h - rh, rh));
  const taper = P.base_type.endsWith('taper'), square = P.base_type.startsWith('legs_square');
  const rTop = square ? ls / Math.SQRT2 : ls / 2, rBot = taper ? rTop * 0.6 : rTop;
  for (const [cx, cy] of [[x0 + ls / 2, y0 + ls / 2], [x0 + w - ls / 2, y0 + ls / 2], [x0 + ls / 2, y0 + dd - ls / 2], [x0 + w - ls / 2, y0 + dd - ls / 2]]) {
    const len = h - rh + 0.5;                                  // sinks 0.5 mm into the frame to join
    const g = new THREE.CylinderGeometry(rTop, rBot, len, square ? 4 : 40);   // Y axis, radiusTop at +Y
    if (square) g.rotateY(Math.PI / 4);
    g.rotateX(Math.PI / 2);                                    // Z axis, wide end on top
    g.translate(cx, cy, len / 2);
    acc = csg(acc, brush(g), ADDITION);
  }
  return acc.geometry;
}

// ---- scene: drawer instances (sharing geometry) and cabinet
let inst = [], cabMeshes = [], baseMeshes = [];
function buildScene() {
  while (group.children.length) group.remove(group.children[0]);
  inst = []; cabMeshes = []; baseMeshes = [];
  const cab = P.mode === 'cabinet';
  const d = cabDims();
  // preview of several identical modules joined (stacked / side by side): they fit with no gap
  const nx = cab ? P.mod_x : 1, nz = cab ? P.mod_z : 1;
  for (let mz = 0; mz < nz; mz++) for (let mx = 0; mx < nx; mx++) {
    const mg = new THREE.Group(); mg.position.set(mx * d.W, 0, mz * d.H); group.add(mg);
    const cells = cab ? [...Array(P.cols * P.rows).keys()] : [0];
    for (const n of cells) {
      const i = cab ? n % P.cols : 0, j = cab ? Math.floor(n / P.cols) : 0;
      const rec = { ox: cab ? P.cab_wall + i * d.px + P.gap / 2 : 0, oz: cab ? P.cab_wall + j * d.pz + P.gap / 2 : 0 };
      for (const k of ['body', 'front', 'handle']) {
        if (!meshes[k]) continue;
        const m = new THREE.Mesh(meshes[k].geometry, mats[k]); mg.add(m); rec[k] = m;
      }
      inst.push(rec);
    }
    if (meshes.cabinet) { const m = new THREE.Mesh(meshes.cabinet.geometry, mats.cabinet); mg.add(m); cabMeshes.push(m); }
    if (meshes.base && mz === 0) { const m = new THREE.Mesh(meshes.base.geometry, mats.base); mg.add(m); baseMeshes.push(m); }
  }
  group.position.z = meshes.base ? P.base_h : 0;   // the cabinet rests on the base; the base touches the floor
  layout();
}
function layout() {
  const cab = P.mode === 'cabinet';
  const e = parseFloat($('explode').value);
  const open = cab ? (parseFloat($('open').value) / 100) * (P.depth - P.front_t - 8) : 0;
  for (const r of inst) {
    if (r.body) r.body.position.set(r.ox, -open, r.oz);
    if (r.front) r.front.position.set(r.ox, -open - e * 0.5, r.oz);
    if (r.handle) r.handle.position.set(r.ox, -open - e, r.oz);
  }
  for (const m of cabMeshes) m.position.set(0, CAB_Y(), 0);
  for (const m of baseMeshes) m.position.set(0, CAB_Y(), -P.base_h);
}
const layoutExplode = layout;

let needFrame = true;
function frame() {
  needFrame = false;
  const box3 = new THREE.Box3().setFromObject(group);
  const c = box3.getCenter(new THREE.Vector3()), s = box3.getSize(new THREE.Vector3());
  const r = Math.max(s.x, s.y, s.z);
  controls.target.copy(c);
  camera.position.set(c.x - r * 1.1, c.y - r * 2.0, c.z + r * 1.1);
  controls.update();
}

// ---------------------------------------------------------------- export
const stl = new STLExporter();
// geometry of a part ready to export; with "orient" it lies in print position
function exportGeometry(key, forceOrient) {
  const src = meshes[key];
  if (!src) return null;
  const g = src.geometry.clone();
  if (forceOrient || $('orient').checked) {
    // the front face (Y=0, normal -Y) faces up and the part rests on its glue/bottom face
    if (key === 'base') g.rotateX(Math.PI);          // top frame on the bed, legs pointing up
    else if (key !== 'body') g.rotateX(-Math.PI / 2);
    g.computeBoundingBox(); g.translate(0, 0, -g.boundingBox.min.z);
    if (key !== 'body') { const bb = g.boundingBox; g.translate(-bb.min.x, 0, 0); }
  }
  return g;
}
function exportPart(key, filename) {
  const g = exportGeometry(key);
  if (!g) { alert('This part does not exist with the current settings (no added handle).'); return; }
  const m = new THREE.Mesh(g);
  const data = stl.parse(m, { binary: true });
  const blob = new Blob([data], { type: 'model/stl' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const tag = () => `drawer_${P.width}x${P.depth}x${P.height}`;
$('ex_base').onclick = () => exportPart('base', `base_${P.base_type}_${P.base_h}mm.stl`);
$('base_type').addEventListener('change', applyMode);
$('ex_cab').onclick = () => { const d = cabDims(); exportPart('cabinet', `cabinet_${P.cols}x${P.rows}_${d.W.toFixed(0)}x${d.D.toFixed(0)}x${d.H.toFixed(0)}.stl`); };
$('ex_body').onclick = () => exportPart('body', `${tag()}_body.stl`);
$('ex_front').onclick = () => exportPart('front', `${tag()}_front.stl`);
$('ex_handle').onclick = () => exportPart('handle', `${tag()}_handle_${P.handle_type}.stl`);
$('ex_all').onclick = () => {
  exportPart('body', `${tag()}_body.stl`);
  setTimeout(() => exportPart('front', `${tag()}_front.stl`), 300);
  if (meshes.handle) setTimeout(() => exportPart('handle', `${tag()}_handle_${P.handle_type}.stl`), 600);
};

// ---------------------------------------------------------------- export 3MF with color (Bambu Studio format)
// Each part is a separate object, laid out for printing, with its filament assigned. They are arranged in rows on the bed.
function build3MF() {
  const cab = P.mode === 'cabinet';
  const defs = [
    ...(cab ? [['cabinet', 'Cabinet', P.cab_color]] : []),
    ...(cab && P.base_type !== 'none' ? [['base', 'Base', P.base_color]] : []),
    ['body', 'Drawer body', P.body_color],
    ['front', 'Front', P.front_color],
    ['handle', 'Handle', P.handle_color],
  ].filter(([k]) => meshes[k]);
  const colors = [];                                   // distinct filaments, in order
  const fil = (c) => { c = c.toLowerCase(); let i = colors.indexOf(c); if (i < 0) { colors.push(c); i = colors.length - 1; } return i + 1; };
  const bed = P.bed, gap = 10;
  let x = gap, y = gap, rowH = 0, id = 0;
  const objs = [], items = [], cfg = [];
  const f = (n) => +n.toFixed(4);
  for (const [key, name, color] of defs) {
    const g = exportGeometry(key, true);
    g.computeBoundingBox();
    const sz = g.boundingBox.getSize(new THREE.Vector3());
    g.translate(-g.boundingBox.min.x, -g.boundingBox.min.y, 0);
    // shared vertices
    const pos = g.attributes.position, idx = g.index;
    const map = new Map(), verts = [], tris = [];
    const vid = (i) => {
      const a = f(pos.getX(i)), b = f(pos.getY(i)), c = f(pos.getZ(i)), k = a + ',' + b + ',' + c;
      let v = map.get(k); if (v === undefined) { v = verts.length; map.set(k, v); verts.push([a, b, c]); } return v;
    };
    const n = idx ? idx.count : pos.count;
    for (let i = 0; i < n; i += 3) {
      const t = [0, 1, 2].map((j) => vid(idx ? idx.getX(i + j) : i + j));
      if (t[0] !== t[1] && t[1] !== t[2] && t[0] !== t[2]) tris.push(t);
    }
    id++;
    const ex = fil(color);
    objs.push(`<object id="${id}" name="${name}" type="model" pid="100" pindex="${ex - 1}"><mesh><vertices>${verts.map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices><triangles>${tris.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles></mesh></object>`);
    if (x + sz.x > bed - gap && x > gap) { x = gap; y += rowH + gap; rowH = 0; }
    items.push(`<item objectid="${id}" transform="1 0 0 0 1 0 0 0 1 ${f(x)} ${f(y)} 0" printable="1"/>`);
    cfg.push(`<object id="${id}"><metadata key="name" value="${name}"/><metadata key="extruder" value="${ex}"/></object>`);
    x += sz.x + gap; rowH = Math.max(rowH, sz.y);
  }
  // Standard 3MF colors (basematerials): slicers that do not recognize our Bambu-style metadata still read these.
  const mats = `<basematerials id="100">${colors.map((c, i) => `<base name="Filament ${i + 1}" displaycolor="${c.toUpperCase()}"/>`).join('')}</basematerials>`;
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">Drawer Generator</metadata><metadata name="BambuStudio:3mfVersion">1</metadata><resources>${mats}${objs.join('')}</resources><build>${items.join('')}</build></model>`;
  const files = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(model),
    'Metadata/model_settings.config': strToU8(`<?xml version="1.0" encoding="UTF-8"?>\n<config>${cfg.join('')}</config>`),
    'Metadata/project_settings.config': strToU8(JSON.stringify({ filament_colour: colors.map((c) => c.toUpperCase()) })),
  };
  return { data: zipSync(files, { level: 6 }), colors, count: defs.length };
}
function export3MF() {
  const r = build3MF();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([r.data], { type: 'model/3mf' }));
  a.download = P.mode === 'cabinet' ? `cabinet_${P.cols}x${P.rows}_color.3mf` : `${tag()}_color.3mf`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('ex_3mf').onclick = export3MF;

// Interference check: volume shared between a drawer (with its front and handle in place) and the cabinet. Must be 0.
function fitCheck(col = 0, row = 0) {
  const d = cabDims();
  const ox = P.cab_wall + col * d.px + P.gap / 2, oz = P.cab_wall + row * d.pz + P.gap / 2;
  const c = new Brush(ni(meshes.cabinet.geometry.clone())); c.position.set(0, CAB_Y(), 0); c.updateMatrixWorld();
  const out = {};
  for (const k of ['body', 'front']) {
    const b = new Brush(ni(meshes[k].geometry.clone())); b.position.set(ox, 0, oz); b.updateMatrixWorld();
    out[k] = evaluator.evaluate(b, c, INTERSECTION, new Brush()).geometry.attributes.position.count;
  }
  return out;
}
// ---------------------------------------------------------------- 3D thumbnails of handles and textures
// Each option is built once with a sample size (80 × 40 front) and drawn small with the current colors.
function withSample(over, fn) {
  const saved = {}; for (const k in over) saved[k] = P[k];
  Object.assign(P, over);
  try { return fn(); } finally { Object.assign(P, saved); }
}
function scheduleThumbs() { clearTimeout(scheduleThumbs.t); scheduleThumbs.t = setTimeout(renderThumbs, 120); }
function initThumbs() {
  const W = 300, H = 225;
  const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  r.setPixelRatio(1); r.setSize(W, H, false);
  const sc = new THREE.Scene(); sc.background = new THREE.Color(0x0f1216);
  const cam = new THREE.PerspectiveCamera(38, W / H, 1, 1000); cam.up.set(0, 0, 1);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x445566, 1.2); sc.add(hemi);
  const l1 = new THREE.DirectionalLight(0xffffff, 1.8); l1.position.set(-100, -200, 250); sc.add(l1);
  const l2 = new THREE.DirectionalLight(0xffffff, 0.5); l2.position.set(200, 100, 60); sc.add(l2);
  // raking light with shadows, for textures only: seen head-on, the relief shows through the shadows of the grooves
  r.shadowMap.enabled = true;
  const lt = new THREE.DirectionalLight(0xffffff, 2.6);
  lt.position.set(40 - 80, -40, 20 + 80); lt.target.position.set(40, 0, 20); sc.add(lt, lt.target);
  lt.castShadow = true; lt.shadow.mapSize.set(1024, 1024); lt.shadow.bias = -0.0008;
  Object.assign(lt.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 300 });
  const ocam = new THREE.OrthographicCamera(-20, 20, 15, -15, 1, 400);   // 40 × 30 mm window centered on the front
  ocam.position.set(40, -100, 20); ocam.up.set(0, 0, 1); ocam.lookAt(40, 0, 20);
  const mf = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 });
  const mh = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 });
  thumbState = { r, sc, cam, mf, mh, hemi, l1, l2, lt, ocam, items: [] };
  const add = (kind, key, front, handle) => thumbState.items.push({ kind, key, front, handle });
  for (const [h] of HANDLES) {
    const d = HANDLE_DEFAULTS[h] || [30, 10];
    const g = withSample({ width: 80, height: 40, front_t: 3, join_h: 0, texture: 'none', handle_type: h, handle_size: d[0], handle_proj: d[1] },
      () => ({ front: buildFront(), handle: buildHandle() }));
    for (const x of [g.front, g.handle]) x?.computeVertexNormals();
    add('handle', h, g.front, g.handle);
  }
  // bases: a simplified sample cabinet (1 × 2) resting on each base
  for (const [b] of BASES) {
    const s = withSample({ mode: 'cabinet', cols: 1, rows: 2, base_type: b, base_h: 30, base_inset: 5, leg_size: 14 },
      () => ({ base: buildBase(), dims: cabDims() }));
    const cab = box(0, 0, 0, s.dims.W, s.dims.D, s.dims.H);
    cab.computeVertexNormals(); s.base?.computeVertexNormals();
    thumbState.items.push({ kind: 'base', key: b, front: cab, handle: s.base, lift: s.base ? 30 : 0 });
  }
  for (const [t] of TEXTURES) {
    const f = withSample({ width: 80, height: 40, front_t: 3, join_h: 0, texture: t, handle_type: 'none', tex_depth: 1, tex_pitch: 5 }, () => buildFront());
    f.computeVertexNormals();
    add('texture', t, f, null);
  }
}
function renderThumbs() {
  if (!thumbState) return;
  const { r, sc, cam, mf, mh, items } = thumbState;
  mf.color.set(P.front_color); mh.color.set(P.handle_color);
  const mc = (thumbState.mc ||= new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.05 }));
  const mb = (thumbState.mb ||= new THREE.MeshStandardMaterial({ roughness: 0.6, metalness: 0.05 }));
  mc.color.set(P.cab_color); mb.color.set(P.base_color);
  const PICK = { handle: 'handle_type', texture: 'texture', base: 'base_type' };
  for (const it of items) {
    const tile = pickers[PICK[it.kind]].tiles[it.key];
    const isBase = it.kind === 'base';
    const meshes = [new THREE.Mesh(it.front, isBase ? mc : mf)];
    if (it.handle) meshes.push(new THREE.Mesh(it.handle, isBase ? mb : mh));
    if (isBase) meshes[0].position.set(0, 0, it.lift);   // the sample cabinet sits on top of the base
    const isTex = it.kind === 'texture';
    // textures: head-on, relief window only, with raking light; the rest: normal light
    const { hemi, l1, l2, lt, ocam } = thumbState;
    hemi.intensity = isTex ? 0.5 : 1.2; l1.visible = l2.visible = !isTex; lt.visible = isTex;
    meshes.forEach((m) => { m.castShadow = m.receiveShadow = isTex; sc.add(m); });
    if (it.kind === 'handle') { cam.position.set(-8, -60, 52); cam.lookAt(40, -2, 20); }
    else if (isBase) { cam.position.set(-95, -190, 100); cam.lookAt(43, 50, 50); }
    r.render(sc, isTex ? ocam : cam);
    let img = tile.th.querySelector('img');
    if (!img) { img = document.createElement('img'); img.alt = ''; img.draggable = false; tile.th.append(img); }
    img.src = r.domElement.toDataURL('image/jpeg', 0.88);
    meshes.forEach((m) => sc.remove(m));
  }
}
function startThumbs() { try { initThumbs(); renderThumbs(); } catch (e) { console.error('thumbnails:', e); } }

// Minimum clearance (mm) between tongue and groove along its whole height. Must be > 0 (≈ the chosen clearance). null = no connectors.
// (Testing stacking with a CSG intersection of two touching cabinets gives false positives; so the analytic profile is checked instead.)
function connectorClearance() {
  const h = connH(); if (P.conn_type === 'none' || h < 1) return null;
  // the groove is the tongue enlarged by `tol` per side and 0.4 mm deeper: side clearance = tol, tip clearance = 0.4
  return { sideClearance: P.conn_tol, tipClearance: 0.4, tongueTip: +Math.max(1.5, P.conn_d - 1.6 * h).toFixed(1) };
}
const meshVolume = (g) => computeMeshVolume(new THREE.Mesh(ni(g.clone())));
window.__drawer = { P, rebuild, meshes, camera, controls, cabDims, frame, fitCheck, connectorClearance, group, meshVolume, connectors, build3MF, joinParams, railProfile, polyZ, bumpSpheres, sphereAt };
rebuild();
setTimeout(startThumbs, 30);   // after the first draw, so loading is not delayed
