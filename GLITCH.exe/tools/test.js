/* Checks geometry, hotspots, every animation frame and every written file. */
'use strict';
const fs = require('fs'), path = require('path'), assert = require('assert');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const G = require('../source/glitch-core.js'), W = require('./winformat.js'), { roles } = require('../source/roles.json');
G.useCanvas((w, h) => createCanvas(w, h));
const FX = G.FX, SIZES = [32, 48, 64, 96, 128], root = path.join(__dirname, '..');
let checks = 0; const ok = (v, m) => { checks++; assert(v, m); };

const M = 48;
const canvases = {};
// Draws into one reused canvas and reads back the given box (default: the whole cell).
function px(N, draw, x0 = 0, y0 = 0, w = N, h = N) {
  const x = (canvases[N] = canvases[N] || createCanvas(N + 2 * M, N + 2 * M).getContext('2d'));
  x.clearRect(0, 0, N + 2 * M, N + 2 * M); draw(x);
  const d = x.getImageData(x0 + M, y0 + M, w, h).data;
  return (X, Y) => { const i = ((Y - y0) * w + X - x0) * 4; return [d[i], d[i + 1], d[i + 2], d[i + 3]]; };
}
const TIP = { arrow: 1, help: 1, work: 1, pin: 1, person: 1, hand: 1, up: 1, pen: 1 };

for (const preset of Object.keys(G.PRESETS)) {
  const o = G.settings({ preset });
  for (const N of SIZES) for (const shape of G.SHAPES) {
    const loader = shape === 'busy' || shape === 'work', m = loader ? FX.loader(shape, N, o, 0).model : G.build(shape, N), [hx, hy] = m.hot;
    ok(Number.isInteger(hx) && Number.isInteger(hy) && hx >= 0 && hy >= 0 && hx < N && hy < N, `${shape}@${N} hotspot`);
    const rest = px(N, (x) => G.render(x, m, FX.rest(o), M, M, M), -1, -1, N + 2, N + 2);
    if (shape !== 'busy') ok(rest(hx, hy)[3] >= 128, `${shape}@${N} is transparent at its hotspot`);
    // Both keylines present: visible on black and on white.
    let dark = 0, light = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const p = rest(x, y); if (p[3] > 200) { const l = p[0] * 0.3 + p[1] * 0.6 + p[2] * 0.1; if (l < 40) dark++; if (l > 215) light++; } }
    ok(dark > N / 2 && light > N / 2, `${shape}@${N} contrast ${dark}/${light}`);
    ok(rest(0, 0)[3] === 0 && rest(N - 1, 0)[3] === 0, `${shape}@${N} corners must be transparent`);

    const frames = [];
    if (loader) for (let i = 0; i < FX.LOADER; i++) { const L = FX.loader(shape, N, o, i); ok(L.model.hot[0] === hx && L.model.hot[1] === hy, 'loader hotspot moved'); if (shape === 'work') frames.push(['loader' + i, L.fx, L.model]); }
    else {
      for (let s = 1; s <= 6; s++) { for (let i = 0; i < 4; i++) frames.push(['idle', FX.idle(m, o, i, s)]); for (let i = 0; i < 2; i++) frames.push(['down', FX.down(m, o, i, s)]); for (let i = 0; i < 3; i++) frames.push(['up', FX.up(m, o, i, s)]); for (let i = 0; i < 6; i++) frames.push(['right', FX.right(m, o, i, s)]); for (let i = 0; i < 5; i++) frames.push(['denied', FX.denied(m, o, i, s)]); frames.push(['drag', FX.drag(m, o, s / 6, s % 2 ? 1 : -1, s)], ['move', FX.move(m, o, s / 6, s % 2 ? 1 : -1)]); }
    }
    for (const [kind, fx, mm] of frames) {
      const f = px(N, (x) => G.render(x, mm || m, fx, M, M, M), hx - 1, hy - 1, 3, 3);
      // The alpha silhouette around the click pixel must match in every frame (6/255 allows for antialiasing).
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) ok(Math.abs(f(hx + dx, hy + dy)[3] - rest(hx + dx, hy + dy)[3]) <= 6, `${preset} ${shape}@${N} ${kind} moves the hotspot area`);
      if (TIP[shape] && !fx.invert && !fx.flash) { const a = rest(hx, hy), b = f(hx, hy); ok(a.every((v, i) => Math.abs(v - b[i]) <= 6), `${shape}@${N} ${kind} recolours the tip`); }
    }
  }
}
console.log('artwork and animation:', checks, 'checks');

(async () => {
  let files = 0;
  for (const preset of fs.readdirSync(path.join(root, 'cursors'))) for (const r of roles) {
    const dir = path.join(root, 'cursors', preset), a = W.readAni(fs.readFileSync(path.join(dir, r.file + '.ani'))), c = W.readCur(fs.readFileSync(path.join(dir, 'static', r.file + '.cur')));
    ok(a.header[1] === a.frames.length && a.header[2] === a.seq.length && a.seq.length === a.rate.length, r.file + ' header');
    ok(a.seq.every((i) => i < a.frames.length) && a.rate.every((t) => t >= 2), r.file + ' sequence');
    for (const set of [...a.frames, c]) {
      ok(set.map((i) => i.width).join() === SIZES.join(), r.file + ' sizes');
      set.forEach((im, i) => { ok(im.hot.join() === c[i].hot.join() && im.hot.join() === (r.shape === 'busy' || r.shape === 'work' ? FX.loader(r.shape, im.width, G.settings(), 0).model : G.build(r.shape, im.width)).hot.join(), r.file + ' hotspot differs between frames'); });
    }
    // No visible flicker faster than the glitch itself: resting time dominates.
    if (r.shape !== 'busy' && r.shape !== 'work') { const total = a.rate.reduce((s, t) => s + t, 0), busy = a.rate.reduce((s, t, i) => s + (a.seq[i] ? t : 0), 0); ok(busy / total < 0.12, r.file + ' glitches too often'); }
    files += 2;
  }
  const at = JSON.parse(fs.readFileSync(path.join(root, 'engine/atlas/atlas.json'), 'utf8')), cols = Object.values(at.frames).reduce((s, f) => s + f[1], 0);
  for (const f of fs.readdirSync(path.join(root, 'engine/atlas')).filter((n) => n.endsWith('.png'))) { const im = await loadImage(path.join(root, 'engine/atlas', f)), N = +f.match(/-(\d+)\./)[1]; ok(im.width === cols * N && im.height === Object.keys(at.shapes).length * N, f + ' size'); files++; }
  // Optional: compare the C# port of the tear plan. node tools/test.js --strips strips.txt
  const k = process.argv.indexOf('--strips');
  if (k > 0) {
    const js = []; for (let seed = 1; seed < 6; seed++) for (let i = 0; i < FX.STRIP_STEPS; i++) FX.strips(90, 64, 1, i, seed).forEach((s) => js.push([s.y, s.h, s.x0, s.x1, s.dx, s.split, s.line ? 1 : 0].join()));
    ok(fs.readFileSync(process.argv[k + 1], 'utf8').trim().split(/\r?\n/).join('\n') === js.join('\n').replace(/-0\b/g, '0'), 'C# tear plan differs from the core'); console.log('C# tear plan matches');
  }
  console.log('files:', files, '- all', checks, 'checks passed');
})().catch((e) => { console.error(e.message); process.exit(1); });
