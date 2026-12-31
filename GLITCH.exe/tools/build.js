/*
 * Renders every cursor asset from source/glitch-core.js.
 *
 *   node tools/build.js                         all three presets
 *   node tools/build.js --config my.json        one extra "custom" preset from exported settings
 */
'use strict';
const fs = require('fs'), path = require('path');
const { createCanvas } = require('@napi-rs/canvas');
const G = require('../source/glitch-core.js'), W = require('./winformat.js'), ROLES = require('../source/roles.json');

G.useCanvas((w, h) => createCanvas(w, h));
const ROOT = path.join(__dirname, '..'), SIZES = [32, 48, 64, 96, 128];
const out = (...p) => { const f = path.join(ROOT, ...p); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };

function draw(N, fn) {
  const c = createCanvas(N, N); fn(c.getContext('2d')); return c;
}
function image(N, model, fx) {
  const c = draw(N, (x) => G.render(x, model, fx, 0, 0, 0)), d = c.getContext('2d').getImageData(0, 0, N, N);
  return { width: N, height: N, data: d.data, hot: model.hot, png: N > 64 ? c.toBuffer('image/png') : null };
}
// make(N) -> { model, fx }; returns one multi-size CUR
const multi = (make) => W.cur(SIZES.map((N) => { const q = make(N); return image(N, q.model, q.fx); }));

// Native .ani cannot randomise, so the loop bakes three different glitches at uneven intervals.
function timeline(shape, o) {
  const frames = [], steps = [], add = (make, t) => { frames.push(multi(make)); steps.push([frames.length - 1, t]); };
  const M = (N) => G.build(shape, N);
  if (shape === 'busy' || shape === 'work') {
    for (let i = 0; i < G.FX.LOADER; i++) frames.push(multi((N) => G.FX.loader(shape, N, o, i, true)));
    const calm = () => { for (let i = 0; i < G.FX.LOADER; i++) steps.push([i, 3]); };
    calm(); calm();
    for (let i = 0; i < G.FX.LOADER; i++) {
      if (i >= 8 && i <= 13) add((N) => G.FX.loader(shape, N, o, i), 3); else steps.push([i, 3]);
    }
    return { frames, steps };
  }
  frames.push(multi((N) => ({ model: M(N), fx: G.FX.rest(o) })));
  const waits = shape === 'no' ? [2.4, 3.6, 3] : [4.2, 6.4, 3.3];
  waits.forEach((s, k) => {
    steps.push([0, Math.round(60 * s / o.frequency)]);
    const kind = shape === 'no' ? 'denied' : 'idle', n = shape === 'no' ? 5 : 4;
    for (let i = 0; i < n; i++) add((N) => ({ model: M(N), fx: G.FX[kind](M(N), o, i, k + 1) }), 2);
  });
  return { frames, steps };
}

// Frame names in atlas column order, shared with the live engine through atlas.json.
const FRAMES = [['rest', 1], ['idle1', 4], ['idle2', 4], ['idle3', 4], ['down', 2], ['held', 1], ['up', 3], ['right', 6], ['moveL', 2], ['moveR', 2], ['dragL', 3], ['dragR', 3], ['enter', 2]];
function liveFx(m, o, name, i) {
  const F = G.FX;
  if (/^idle/.test(name)) return F.idle(m, o, i, +name[4]);
  if (name === 'held') return F.held(m, o);
  if (/^move/.test(name)) return F.move(m, o, i ? 1 : 0.55, name === 'moveL' ? -1 : 1);
  if (/^drag/.test(name)) return F.drag(m, o, 0.3 + 0.35 * i, name === 'dragL' ? -1 : 1, i + 1);
  return name === 'rest' ? F.rest(o) : F[name](m, o, i, 2);
}
function atlas(preset, o, N, shapes) {
  const cols = FRAMES.reduce((a, f) => a + f[1], 0), c = createCanvas(cols * N, shapes.length * N), x = c.getContext('2d');
  shapes.forEach((shape, row) => {
    const m = G.build(shape, N); let col = 0;
    FRAMES.forEach(([name, n]) => { for (let i = 0; i < n; i++) x.drawImage(draw(N, (q) => {
      if (name === 'enter') G.morph(q, G.build(shape === 'arrow' ? 'hand' : 'arrow', N), m, o, i, 3, 0, 0, 0);
      else G.render(q, m, liveFx(m, o, name, i), 0, 0, 0);
    }), col++ * N, row * N); });
  });
  fs.writeFileSync(out('engine', 'atlas', preset + '-' + N + '.png'), c.toBuffer('image/png'));
}

function buildPreset(name, o) {
  fs.rmSync(path.join(ROOT, 'cursors', name), { recursive: true, force: true });
  ROLES.roles.forEach((r) => {
    const t = timeline(r.shape, o);
    fs.writeFileSync(out('cursors', name, r.file + '.ani'), W.ani(t.frames, t.steps, 'GLITCH.exe ' + r.title));
    fs.writeFileSync(out('cursors', name, 'static', r.file + '.cur'), t.frames[0]);
  });
  const live = ROLES.roles.filter((r) => r.ocr && r.shape !== 'busy' && r.shape !== 'work');
  SIZES.forEach((N) => atlas(name, o, N, live.map((r) => r.shape)));
  return live;
}

const arg = process.argv.indexOf('--config'), jobs = {};
if (arg > 0) jobs.custom = G.settings(JSON.parse(fs.readFileSync(process.argv[arg + 1], 'utf8').replace(/^\uFEFF/, '')));
else Object.keys(G.PRESETS).forEach((p) => { jobs[p] = G.settings({ preset: p }); });

let live;
for (const [name, o] of Object.entries(jobs)) { live = buildPreset(name, o); console.log('built cursors/' + name); }

let col = 0; const manifest = { sizes: SIZES, frames: {}, shapes: {} };
FRAMES.forEach(([n, k]) => { manifest.frames[n] = [col, k]; col += k; });
live.forEach((r, row) => { manifest.shapes[r.shape] = { row, ocr: r.ocr, hot: SIZES.map((N) => G.build(r.shape, N).hot).flat() }; });
fs.writeFileSync(out('engine', 'atlas', 'atlas.json'), JSON.stringify(manifest, null, 1));

G.SHAPES.forEach((s) => fs.writeFileSync(out('source', 'svg', s + '.svg'), G.toSVG(s, 128)));
console.log('built engine/atlas and source/svg');
