import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { zipSync, strToU8 } from 'three/addons/libs/fflate.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Brush, Evaluator, SUBTRACTION, INTERSECTION, ADDITION, computeMeshVolume } from 'three-bvh-csg';

// Ejes (igual que drawer.scad): X = ancho, Y = profundidad (frente en Y=0, crece hacia +Y), Z = alto.

// ---------------------------------------------------------------- parámetros
const DEFAULTS = {
  width: 80, depth: 100, height: 40,
  wall: 2, bottom: 2, front_t: 3, lip: 2, divider: 0,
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
  ['width', 'Ancho', 30, 300, 1], ['depth', 'Profundidad', 30, 300, 1], ['height', 'Alto', 15, 150, 1],
  ['wall', 'Pared', 1, 6, 0.2], ['bottom', 'Fondo', 1, 6, 0.2], ['front_t', 'Grosor del frente', 2, 8, 0.2],
  ['lip', 'Borde del frente', 0, 6, 0.5], ['divider', 'Divisor interno (0 = no)', 0, 1, 1],
];
const HANDLES = [
  ['none', 'Ninguno'], ['bar', 'Barra horizontal'], ['vbar', 'Barra vertical'], ['knob', 'Perilla'],
  ['twin', 'Dos perillas'], ['arch', 'Arco'], ['cup', 'Cuenco'], ['tab', 'Lengüeta superior'],
  ['finger', 'Hendidura redonda'], ['scoop', 'Muesca en borde superior'], ['cord', 'Agujero para cordón'],
];
const TEXTURES = [
  ['none', 'Lisa'], ['ribs', 'Estrías verticales'], ['hribs', 'Estrías horizontales'], ['grid', 'Cuadrícula'],
  ['dots', 'Puntos'], ['diamonds', 'Rombos'], ['hex', 'Hexágonos'], ['diag', 'Diagonales'],
  ['waves', 'Ondas'], ['bricks', 'Ladrillos'],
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
[['cols', 'Columnas', 1, 4, 1], ['rows', 'Filas (cajones apilados)', 1, 6, 1],
 ['cab_wall', 'Pared exterior del mueble', 2, 8, 0.5], ['gap', 'Separación entre frentes', 0.5, 4, 0.5],
 ['clear', 'Holgura del cajón (por lado)', 0.1, 1, 0.1], ['back_t', 'Fondo trasero', 2, 8, 0.5],
 ['rail_n', 'Rieles de guía por cajón (0 = sin)', 0, 3, 1], ['rail_w', 'Ancho de cada riel', 2, 8, 0.5]]
  .forEach((c) => addSlider($('cab_sliders'), ...c));
const BASES = [
  ['none', 'Sin base'], ['plinth', 'Zócalo (marco hueco)'], ['legs_round', 'Patas redondas'],
  ['legs_taper', 'Patas redondas cónicas'], ['legs_square', 'Patas cuadradas'], ['legs_square_taper', 'Patas cuadradas cónicas'],
];
const CONNS = [['none', 'Sin conexión'], ['both', 'Machihembrado: arriba/abajo y costados'], ['vertical', 'Solo arriba/abajo'], ['sides', 'Solo costados']];
addSlider($('mod_sliders'), 'conn_d', 'Ancho de la lengüeta', 5, 14, 0.5);
addSlider($('mod_sliders'), 'conn_h', 'Altura de la lengüeta', 2, 5, 0.5);
addSlider($('mod_sliders'), 'conn_tol', 'Holgura lengüeta/ranura', 0.1, 0.5, 0.05);
addSlider($('mod_sliders'), 'conn_stop', 'Tope trasero (0 = sin tope)', 0, 8, 1);
addSlider($('mod_sliders'), 'conn_bump', 'Resalte de traba (0 = sin)', 0, 1.2, 0.1);
addSlider($('mod_sliders'), 'mod_x', 'Vista: módulos a lo ancho', 1, 4, 1);
addSlider($('mod_sliders'), 'mod_z', 'Vista: módulos apilados', 1, 4, 1);
addSlider($('base_sliders'), 'base_h', 'Altura de la base', 5, 80, 1);
addSlider($('base_sliders'), 'base_inset', 'Retranqueo desde el borde', 0, 20, 1);
addSlider($('base_sliders'), 'leg_size', 'Grosor de las patas', 8, 30, 1);
addSlider($('handle_sliders'), 'handle_size', 'Tamaño del picaporte', 10, 120, 1);
addSlider($('handle_sliders'), 'handle_proj', 'Cuánto sobresale', 4, 30, 1);
addSlider($('tex_sliders'), 'tex_depth', 'Profundidad del relieve', 0.2, 1.5, 0.1);
addSlider($('tex_sliders'), 'tex_pitch', 'Separación', 2, 15, 0.5);

function fillSelect(id, list, key) {
  const el = $(id);
  el.innerHTML = list.map(([v, l]) => `<option value="${v}">${l}</option>`).join('');
  el.value = P[key];
  el.addEventListener('change', () => { P[key] = el.value; schedule(); });
}
// tamaño y saliente recomendados para cada picaporte [tamaño, saliente]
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
// ---------------------------------------------------------------- selectores visuales
// Los <select> quedan ocultos como "estado"; cada opción se muestra como una tarjeta con su dibujo.
const pickers = {};
// Cada selector es un carrusel: una tira horizontal que se desplaza (flechas, arrastre o gesto táctil) y muestra la opción elegida arriba.
function makePicker(selectId, list) {
  const sel = $(selectId); sel.style.display = 'none';
  const car = document.createElement('div'); car.className = 'carousel';
  const head = document.createElement('div'); head.className = 'car-head';
  const prev = document.createElement('button'); prev.type = 'button'; prev.className = 'car-btn'; prev.textContent = '‹'; prev.title = 'Anterior';
  const next = document.createElement('button'); next.type = 'button'; next.className = 'car-btn'; next.textContent = '›'; next.title = 'Siguiente';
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
  const step = () => (tiles[order[0]].b.offsetWidth + 8) * 2;                  // las flechas avanzan de a dos tarjetas
  const updateArrows = () => {
    prev.disabled = track.scrollLeft <= 1;
    next.disabled = track.scrollLeft >= track.scrollWidth - track.clientWidth - 1;
  };
  prev.onclick = () => track.scrollBy({ left: -step(), behavior: 'smooth' });
  next.onclick = () => track.scrollBy({ left: step(), behavior: 'smooth' });
  track.addEventListener('scroll', updateArrows, { passive: true });
  // arrastrar con el mouse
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
  requestAnimationFrame(() => refresh(false));                                  // una vez que ya hay medidas
  return (pickers[selectId] = { tiles, refresh });
}
makePicker('handle_type', HANDLES);
makePicker('texture', TEXTURES);
makePicker('conn_type', CONNS);
makePicker('base_type', BASES);

// iconos de la conexión entre módulos (la lengüeta en color de acento)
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
  if (thumbState) scheduleThumbs();    // las miniaturas usan los colores actuales
}
var thumbState = null;               // var: se consulta antes de que termine de cargar el módulo
applyColors();
const group = new THREE.Group(); scene.add(group);
const meshes = { body: null, front: null, handle: null };

function resize() {
  const v = $('view'); const w = v.clientWidth, h = v.clientHeight;
  renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();
(function loop() { controls.update(); renderer.render(scene, camera); requestAnimationFrame(loop); })();

// ---------------------------------------------------------------- helpers geométricos
const EPS = 0.01;
const ni = (g) => { const n = g.index ? g.toNonIndexed() : g; n.deleteAttribute('uv'); return n; };
const merge = (gs) => mergeGeometries(gs.map(ni), false);

// caja con esquina mínima en (x,y,z)
function box(x, y, z, w, d, h) {
  const g = new THREE.BoxGeometry(w, d, h);
  g.translate(x + w / 2, y + d / 2, z + h / 2);
  return g;
}
// cilindro con eje Y, desde y0 hasta y0+len, centrado en (cx, cz)
function cylY(cx, cz, y0, len, r1, r2 = r1, seg = 32, rotY = 0) {
  // CylinderGeometry(radiusTop(+Y), radiusBottom(-Y))
  const g = new THREE.CylinderGeometry(r2, r1, len, seg);
  if (rotY) g.rotateY(rotY);
  g.translate(cx, y0 + len / 2, cz);
  return g;
}
// polígono 2D (x,z) extruido a lo largo de Y, cubriendo y ∈ [y0, y0+len]
function polyY(pts, y0, len) {
  const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false });
  g.rotateX(Math.PI / 2);       // shape.y -> z, extrusión hacia -Y
  g.translate(0, y0 + len, 0);  // ahora y ∈ [y0, y0+len]
  return g;
}
// recorte Sutherland–Hodgman de un polígono contra un rectángulo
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

// ---------------------------------------------------------------- rieles
// Dos o más "lengüetas" en el piso de cada hueco del mueble, que entran en ranuras bajo el cajón.
// Guían el cajón de costado y lo apoyan sobre una superficie mínima (menos roce).
function railGrooveDepth() {
  return Math.max(0, Math.min(1.2, P.bottom - 0.8));   // deja al menos 0,8 mm de piso en el cajón
}
// posiciones X de los rieles, relativas al origen del cajón (esquina del frente)
function railCenters() {
  const ow = P.width - 2 * P.lip + 2 * P.clear;
  const start = P.lip - P.clear;
  const c = [];
  for (let k = 0; k < P.rail_n; k++) c.push(start + (ow * (k + 1)) / (P.rail_n + 1));
  return c;
}

// ---------------------------------------------------------------- piezas
function buildBody() {
  const { width, depth, height, wall, bottom, front_t, lip } = P;
  const bw = width - 2 * lip, bh = height - 2 * lip, bd = depth - front_t;
  const x0 = lip, z0 = lip, y0 = front_t;
  const iw = bw - 2 * wall, wh = bh - bottom;
  // ranuras en la cara inferior donde entran los rieles del mueble
  const useRails = P.mode === 'cabinet' && P.rail_n > 0;
  const gd = railGrooveDepth();
  let floor = box(x0, y0, z0, bw, bd, bottom);
  if (useRails && gd > 0) {
    const gw = P.rail_w + 2 * P.clear;
    const grooves = railCenters().map((xc) => box(xc - gw / 2, y0 - 1, z0 - 1, gw, bd + 2, 1 + gd));
    floor = subtractAll(floor, [merge(grooves)]);
  }
  const parts = [
    floor,                                                   // fondo
    box(x0, y0, z0 + bottom, wall, bd, wh),                  // pared izquierda
    box(x0 + bw - wall, y0, z0 + bottom, wall, bd, wh),      // pared derecha
    box(x0 + wall, y0 + bd - wall, z0 + bottom, iw, wall, wh), // trasera
  ];
  if (P.divider >= 1) parts.push(box(width / 2 - wall / 2, y0, z0 + bottom, wall, bd - wall, wh * 0.95));
  return merge(parts);
}

function textureCutters() {
  const { width: W, height: H, tex_depth: d, tex_pitch: p, texture: t } = P;
  const g = p / 2, m = 3, cs = [];
  const x1 = W - m, z1 = H - m;
  const X = (x, w) => (a) => a; // (reservado)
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
  return subtractAll(box(0, 0, 0, width, front_t, height), cut);
}

// perilla con cabeza redondeada: base plana contra el frente, sin voladizos
function knobGeo(cx, cz, diameter, height) {
  const r = diameter / 2, dome = Math.min(r * 0.8, height * 0.6);
  const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(r, 0)];
  const steps = 10;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * (Math.PI / 2);
    pts.push(new THREE.Vector2(r * Math.cos(a), height - dome + dome * Math.sin(a)));
  }
  const g = new THREE.LatheGeometry(pts, 40);   // eje Y, base en y=0, punta en y=height
  g.rotateX(Math.PI);                            // la punta apunta hacia -Y
  g.translate(cx, 0, cz);
  return ni(g);
}

function buildHandle() {
  const { width, height, handle_type: h, handle_size: hs, handle_proj: pr } = P;
  const cx = width / 2, cz = height / 2;
  if (h === 'bar' || h === 'vbar') {
    // barra redonda sobre dos postes redondos
    const rb = 3.5, rp = 3;
    const len = Math.min(hs, (h === 'bar' ? width : height) - 8);
    const bar = new THREE.CylinderGeometry(rb, rb, len, 32);          // eje Y
    bar.rotateZ(h === 'bar' ? Math.PI / 2 : 0);                       // horizontal (X) o vertical (Z)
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
    g.rotateZ(Math.PI);                 // el arco va hacia -Y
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
    g.rotateY(Math.PI / 2);             // shape.x -> -z', extrusión -> +x
    g.translate(cx - w / 2, 0, 0);
    return ni(g);
  }
  return null; // none / finger / scoop / cord: sin pieza agregada
}

// ---------------------------------------------------------------- reconstrucción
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
      meshes[k] = new THREE.Mesh(g, mats[k]);   // pieza "maestra": no se dibuja, sirve para exportar
    }
    buildScene();
    const ms = Math.round(performance.now() - t0);
    const d = cabDims();
    $('info').textContent = cab
      ? `Mueble ${d.W.toFixed(0)} × ${d.D.toFixed(0)} × ${d.H.toFixed(0)} mm · ${P.cols * P.rows} cajones · ${ms} ms` + (Math.max(d.W, d.D, d.H) > P.bed ? '  ⚠ no entra en la cama de ' + P.bed + ' mm' : '')
      : `Cajón ${P.width} × ${P.depth} × ${P.height} mm · ${ms} ms`;
    if (needFrame) frame();
  } catch (e) {
    console.error(e); $('info').textContent = 'Error: ' + e.message;
  }
  building = false; $('busy').classList.remove('on');
  if (again) { again = false; schedule(); }
}

// ---- mueble: medidas derivadas del cajón
function cabDims() {
  const px = P.width + P.gap, pz = P.height + P.gap;
  const slack = 1;
  return {
    px, pz,
    W: 2 * P.cab_wall + P.cols * px,
    H: 2 * P.cab_wall + P.rows * pz,
    D: (P.depth - P.front_t) + slack + P.back_t,
    ow: P.width - 2 * P.lip + 2 * P.clear,    // hueco por cajón
    oh: P.height - 2 * P.lip + 2 * P.clear,
  };
}
const CAB_Y = () => P.front_t + 0.2;   // la cara del mueble queda justo detrás de los frentes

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
    const rh = P.clear + railGrooveDepth();          // el riel apoya el cajón: altura = holgura + profundidad de ranura
    const rails = [];
    for (let i = 0; i < P.cols; i++) for (let j = 0; j < P.rows; j++) {
      const oz = P.cab_wall + j * d.pz + P.gap / 2 + P.lip - P.clear;
      const ox0 = P.cab_wall + i * d.px + P.gap / 2;
      for (const xc of railCenters()) rails.push(box(ox0 + xc - P.rail_w / 2, 0, oz - 0.5, P.rail_w, d.D - P.back_t, rh + 0.5));
    }
    cabGeo = csg(brush(cabGeo), brush(merge(rails)), ADDITION).geometry;
  }
  // conectores modulares: clavijas arriba y a la derecha, huecos abajo y a la izquierda.
  // Todos los módulos son idénticos, así que cualquier cajonera encaja sobre / al lado de otra igual.
  const c = connectors(d);
  if (c) {
    cabGeo = csg(brush(cabGeo), brush(merge(c.sockets)), SUBTRACTION).geometry;
    if (c.dimples.length) cabGeo = csg(brush(cabGeo), brush(merge(c.dimples)), SUBTRACTION).geometry;
    cabGeo = csg(brush(cabGeo), brush(merge(c.pegs)), ADDITION).geometry;
    if (c.bumps.length) cabGeo = csg(brush(cabGeo), brush(merge(c.bumps)), ADDITION).geometry;
  }
  return cabGeo;
}

// espesor de pared disponible para los huecos (arriba/abajo/costados)
const plateT = () => P.cab_wall + P.gap / 2 + P.lip - P.clear;
const connH = () => Math.max(0, Math.min(P.conn_h, plateT() - 1.4));
function connectors(d) {
  const kind = P.conn_type;
  const h = connH();
  if (kind === 'none' || h < 1) return null;
  // Machihembrado: lengüetas trapezoidales (arriba y a la derecha) y ranuras iguales con holgura (abajo y a la izquierda).
  // Corren de adelante hacia atrás, o sea, en el eje de impresión: salen sin soportes y sin voladizos.
  // El módulo nuevo entra deslizando desde ATRÁS; la ranura termina cerrada a `conn_stop` mm del fondo y hace de tope.
  const bw = P.conn_d, tol = P.conn_tol, EMB = 0.3, depth = h + 0.4;
  const tw = Math.max(1.5, bw - 1.6 * h);                      // ancho de la punta (flancos a ~39°, autocentrantes)
  const stop = P.conn_stop;
  const tLen = d.D - stop;                                      // largo de la lengüeta (de y=0 a y=D-stop)
  const tongues = [], grooves = [];
  const gLen = stop > 0 ? tLen + 1 : d.D + 2;                   // sin tope: ranura pasante
  // polígono (x,z) de una lengüeta con su base en `base` hacia `dir`; (cx, cz) es el centro en el plano de la cara
  const tri = (cx, cz, face, axis, dir, grow, emb) => {
    // axis 'z': lengüeta sobre cara horizontal en z=face; axis 'x': sobre cara vertical en x=face. `grow` agranda por la holgura
    const b = bw / 2 + grow, t = tw / 2 + grow, hh = (grow ? depth : h);
    const a0 = face - dir * emb, a1 = face + dir * hh;          // de la base hacia la punta (con `emb` metido en el cuerpo)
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
  // Resalte de traba: una bolita sobre cada lengüeta, cerca de su extremo, que cae en un hoyito del techo de la ranura
  // justo cuando el módulo llega al tope. Hace "clic" y evita que se deslice hacia atrás.
  const bumps = [], dimples = [];
  const bH = Math.max(0, Math.min(P.conn_bump, plateT() - 0.8 - depth - 0.2));   // que quede pared sobre el hoyito
  if (bH >= 0.2) {
    const c = Math.max(0.5, Math.min(1.4, tw / 2 - 0.2));                        // radio de la base del resalte
    const R = (c * c + bH * bH) / (2 * bH);                                      // esfera que da esa base y esa altura
    const dd = bH + 0.2, R2 = R + 0.1;                                           // hoyito: algo más hondo y ancho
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

// ---- base: zócalo (marco hueco) o patas unidas por un marco superior.
// Se imprime aparte y se pega/atornilla debajo del mueble. Coordenadas: X/Y igual que el mueble, Z de 0 (piso) a base_h (cara superior).
function buildBase() {
  if (P.mode !== 'cabinet' || P.base_type === 'none') return null;
  const d = cabDims();
  const h = P.base_h, ins = Math.min(P.base_inset, d.W / 4, d.D / 4);
  const x0 = ins, y0 = ins, w = d.W - 2 * ins, dd = d.D - 2 * ins;
  const rw = Math.min(6, w / 3, dd / 3);                       // ancho del marco
  const frame = (z, ht) => merge([
    box(x0, y0, z, w, rw, ht), box(x0, y0 + dd - rw, z, w, rw, ht),
    box(x0, y0 + rw, z, rw, dd - 2 * rw, ht), box(x0 + w - rw, y0 + rw, z, rw, dd - 2 * rw, ht),
  ]);
  if (P.base_type === 'plinth') return frame(0, h);
  const rh = Math.min(5, h / 2);                               // alto del marco superior
  const ls = Math.min(P.leg_size, w / 3, dd / 3);
  let acc = brush(frame(h - rh, rh));
  const taper = P.base_type.endsWith('taper'), square = P.base_type.startsWith('legs_square');
  const rTop = square ? ls / Math.SQRT2 : ls / 2, rBot = taper ? rTop * 0.6 : rTop;
  for (const [cx, cy] of [[x0 + ls / 2, y0 + ls / 2], [x0 + w - ls / 2, y0 + ls / 2], [x0 + ls / 2, y0 + dd - ls / 2], [x0 + w - ls / 2, y0 + dd - ls / 2]]) {
    const len = h - rh + 0.5;                                  // entra 0,5 mm en el marco para unirse
    const g = new THREE.CylinderGeometry(rTop, rBot, len, square ? 4 : 40);   // eje Y, radiusTop en +Y
    if (square) g.rotateY(Math.PI / 4);
    g.rotateX(Math.PI / 2);                                    // eje Z, la parte ancha arriba
    g.translate(cx, cy, len / 2);
    acc = csg(acc, brush(g), ADDITION);
  }
  return acc.geometry;
}

// ---- escena: instancias de cajones (comparten geometría) y mueble
let inst = [], cabMeshes = [], baseMeshes = [];
function buildScene() {
  while (group.children.length) group.remove(group.children[0]);
  inst = []; cabMeshes = []; baseMeshes = [];
  const cab = P.mode === 'cabinet';
  const d = cabDims();
  // vista previa de varios módulos idénticos pegados (apilados / lado a lado): encajan sin separación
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
  group.position.z = meshes.base ? P.base_h : 0;   // el mueble se apoya sobre la base; la base toca el piso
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

// ---------------------------------------------------------------- exportar
const stl = new STLExporter();
// geometría de una pieza lista para exportar; con "orientar" queda apoyada para imprimir
function exportGeometry(key, forceOrient) {
  const src = meshes[key];
  if (!src) return null;
  const g = src.geometry.clone();
  if (forceOrient || $('orient').checked) {
    // la cara frontal (Y=0, normal -Y) queda hacia arriba y la pieza apoyada sobre su cara de pegado/fondo
    if (key === 'base') g.rotateX(Math.PI);          // marco superior sobre la cama, patas hacia arriba
    else if (key !== 'body') g.rotateX(-Math.PI / 2);
    g.computeBoundingBox(); g.translate(0, 0, -g.boundingBox.min.z);
    if (key !== 'body') { const bb = g.boundingBox; g.translate(-bb.min.x, 0, 0); }
  }
  return g;
}
function exportPart(key, filename) {
  const g = exportGeometry(key);
  if (!g) { alert('Esta pieza no existe con la configuración actual (sin picaporte agregado).'); return; }
  const m = new THREE.Mesh(g);
  const data = stl.parse(m, { binary: true });
  const blob = new Blob([data], { type: 'model/stl' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const tag = () => `cajon_${P.width}x${P.depth}x${P.height}`;
$('ex_base').onclick = () => exportPart('base', `base_${P.base_type}_${P.base_h}mm.stl`);
$('base_type').addEventListener('change', applyMode);
$('ex_cab').onclick = () => { const d = cabDims(); exportPart('cabinet', `cajonera_${P.cols}x${P.rows}_${d.W.toFixed(0)}x${d.D.toFixed(0)}x${d.H.toFixed(0)}.stl`); };
$('ex_body').onclick = () => exportPart('body', `${tag()}_cuerpo.stl`);
$('ex_front').onclick = () => exportPart('front', `${tag()}_frente.stl`);
$('ex_handle').onclick = () => exportPart('handle', `${tag()}_picaporte_${P.handle_type}.stl`);
$('ex_all').onclick = () => {
  exportPart('body', `${tag()}_cuerpo.stl`);
  setTimeout(() => exportPart('front', `${tag()}_frente.stl`), 300);
  if (meshes.handle) setTimeout(() => exportPart('handle', `${tag()}_picaporte_${P.handle_type}.stl`), 600);
};

// ---------------------------------------------------------------- exportar 3MF con color (formato de Bambu Studio)
// Cada pieza es un objeto aparte, apoyado para imprimir, con su filamento asignado. Se acomodan en filas sobre la cama.
function build3MF() {
  const cab = P.mode === 'cabinet';
  const defs = [
    ...(cab ? [['cabinet', 'Mueble', P.cab_color]] : []),
    ...(cab && P.base_type !== 'none' ? [['base', 'Base', P.base_color]] : []),
    ['body', 'Cuerpo del cajón', P.body_color],
    ['front', 'Frente', P.front_color],
    ['handle', 'Picaporte', P.handle_color],
  ].filter(([k]) => meshes[k]);
  const colors = [];                                   // filamentos distintos, en orden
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
    // vértices compartidos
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
    objs.push(`<object id="${id}" name="${name}" type="model"><mesh><vertices>${verts.map((v) => `<vertex x="${v[0]}" y="${v[1]}" z="${v[2]}"/>`).join('')}</vertices><triangles>${tris.map((t) => `<triangle v1="${t[0]}" v2="${t[1]}" v3="${t[2]}"/>`).join('')}</triangles></mesh></object>`);
    if (x + sz.x > bed - gap && x > gap) { x = gap; y += rowH + gap; rowH = 0; }
    items.push(`<item objectid="${id}" transform="1 0 0 0 1 0 0 0 1 ${f(x)} ${f(y)} 0" printable="1"/>`);
    cfg.push(`<object id="${id}"><metadata key="name" value="${name}"/><metadata key="extruder" value="${fil(color)}"/></object>`);
    x += sz.x + gap; rowH = Math.max(rowH, sz.y);
  }
  const model = `<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Application">Generador de cajones</metadata><metadata name="BambuStudio:3mfVersion">1</metadata><resources>${objs.join('')}</resources><build>${items.join('')}</build></model>`;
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
  a.download = P.mode === 'cabinet' ? `cajonera_${P.cols}x${P.rows}_color.3mf` : `${tag()}_color.3mf`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
$('ex_3mf').onclick = export3MF;

// Prueba de interferencia: volumen compartido entre un cajón (con su frente y picaporte en espera) y el mueble. Debe dar 0.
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
// ---------------------------------------------------------------- miniaturas 3D de picaportes y texturas
// Se construye cada opción una vez con una medida de muestra (frente de 80 × 40) y se dibuja chica con los colores actuales.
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
  // luz rasante con sombras, solo para las texturas: vistas de frente, el relieve se ve por las sombras de los surcos
  r.shadowMap.enabled = true;
  const lt = new THREE.DirectionalLight(0xffffff, 2.6);
  lt.position.set(40 - 80, -40, 20 + 80); lt.target.position.set(40, 0, 20); sc.add(lt, lt.target);
  lt.castShadow = true; lt.shadow.mapSize.set(1024, 1024); lt.shadow.bias = -0.0008;
  Object.assign(lt.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 300 });
  const ocam = new THREE.OrthographicCamera(-20, 20, 15, -15, 1, 400);   // recuadro de 40 × 30 mm centrado en el frente
  ocam.position.set(40, -100, 20); ocam.up.set(0, 0, 1); ocam.lookAt(40, 0, 20);
  const mf = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.05 });
  const mh = new THREE.MeshStandardMaterial({ roughness: 0.45, metalness: 0.1 });
  thumbState = { r, sc, cam, mf, mh, hemi, l1, l2, lt, ocam, items: [] };
  const add = (kind, key, front, handle) => thumbState.items.push({ kind, key, front, handle });
  for (const [h] of HANDLES) {
    const d = HANDLE_DEFAULTS[h] || [30, 10];
    const g = withSample({ width: 80, height: 40, front_t: 3, texture: 'none', handle_type: h, handle_size: d[0], handle_proj: d[1] },
      () => ({ front: buildFront(), handle: buildHandle() }));
    for (const x of [g.front, g.handle]) x?.computeVertexNormals();
    add('handle', h, g.front, g.handle);
  }
  // bases: un mueble de muestra (1 × 2) simplificado, apoyado sobre cada base
  for (const [b] of BASES) {
    const s = withSample({ mode: 'cabinet', cols: 1, rows: 2, base_type: b, base_h: 30, base_inset: 5, leg_size: 14 },
      () => ({ base: buildBase(), dims: cabDims() }));
    const cab = box(0, 0, 0, s.dims.W, s.dims.D, s.dims.H);
    cab.computeVertexNormals(); s.base?.computeVertexNormals();
    thumbState.items.push({ kind: 'base', key: b, front: cab, handle: s.base, lift: s.base ? 30 : 0 });
  }
  for (const [t] of TEXTURES) {
    const f = withSample({ width: 80, height: 40, front_t: 3, texture: t, handle_type: 'none', tex_depth: 1, tex_pitch: 5 }, () => buildFront());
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
    if (isBase) meshes[0].position.set(0, 0, it.lift);   // el mueble de muestra sube sobre la base
    const isTex = it.kind === 'texture';
    // texturas: de frente, solo el recuadro de relieve, con luz rasante; el resto: luz normal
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
function startThumbs() { try { initThumbs(); renderThumbs(); } catch (e) { console.error('miniaturas:', e); } }

// Holgura mínima (mm) entre clavija y hueco a lo largo de toda su altura. Debe ser > 0 (≈ la holgura elegida). null = sin conectores.
// (Probar el apilado con intersección CSG de dos muebles que se tocan da falsos positivos; por eso se comprueba el perfil analítico.)
function connectorClearance() {
  const h = connH(); if (P.conn_type === 'none' || h < 1) return null;
  // la ranura es la lengüeta agrandada `tol` por lado y 0,4 mm más profunda: holgura lateral = tol, holgura en la punta = 0,4
  return { holguraLateral: P.conn_tol, holguraPunta: 0.4, puntaLengueta: +Math.max(1.5, P.conn_d - 1.6 * h).toFixed(1) };
}
const meshVolume = (g) => computeMeshVolume(new THREE.Mesh(ni(g.clone())));
window.__drawer = { P, rebuild, meshes, camera, controls, cabDims, frame, fitCheck, connectorClearance, group, meshVolume, connectors, build3MF };
rebuild();
setTimeout(startThumbs, 30);   // después del primer dibujo, para no demorar la carga
