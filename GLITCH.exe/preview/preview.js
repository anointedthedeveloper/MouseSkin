(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); }, FX = Glitch.FX;
  var NAMES = { arrow: 'Normal select', help: 'Help select', work: 'Working in background', busy: 'Busy', cross: 'Precision select', ibeam: 'Text select', pen: 'Handwriting', no: 'Unavailable', ns: 'Vertical resize', ew: 'Horizontal resize', nwse: 'Diagonal resize 1', nesw: 'Diagonal resize 2', move: 'Move', up: 'Alternate select', hand: 'Link select', pin: 'Location select', person: 'Person select', grab: 'Grab', grabbing: 'Grabbing' };
  var HINTS = { photo: 'Click, right-click, drag and flick. The tear moves real background pixels.', white: 'Pure white. The black keyline carries the shape.', black: 'Pure black. The off-white outline carries the shape.', app: 'Hover links, text, edges and panels. Drag the title bar, splitter, corner or map.', targets: 'Click the single pixel in the middle of any target.', own: 'Drop an image here, or click to choose one.' };

  var opts = { preset: 'corrupted', size: 64, reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches };
  var stage = $('stage'), scene = $('scene'), sx = scene.getContext('2d'), regions = [], current = 'photo', forced = null, drag = null;
  var file = document.createElement('input'); file.type = 'file'; file.accept = 'image/*'; file.id = 'own-file';

  var cursor = new GlitchCursor(stage, Object.assign({ source: function () { return scene; } }, opts));
  window.bench = { cursor: cursor, paint: paint, regions: function () { return regions; } };

  function paint() {
    var d = devicePixelRatio || 1, b = stage.getBoundingClientRect();
    scene.width = Math.round(b.width * d); scene.height = Math.round(b.height * d); sx.setTransform(d, 0, 0, d, 0, 0);
    regions = Scenes.list.filter(function (s) { return s[0] === current; })[0][2](sx, b.width, b.height);
  }
  function show(id) {
    current = id; Scenes.app.sel = null; paint(); $('hint').textContent = HINTS[id];
    $('scenes').querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.id === id); });
    cursor.wake();
  }
  $('scenes').innerHTML = Scenes.list.map(function (s) { return '<button type="button" id="scene-' + s[0] + '" data-id="' + s[0] + '">' + s[1] + '</button>'; }).join('');
  $('scenes').onclick = function (e) { if (e.target.dataset.id) show(e.target.dataset.id); };

  /* ---- stage interaction ---- */
  function at(e) { var b = stage.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; }
  function hit(p) { for (var i = regions.length - 1; i >= 0; i--) { var r = regions[i]; if (p[0] >= r.x && p[0] < r.x + r.w && p[1] >= r.y && p[1] < r.y + r.h) return r; } return null; }
  function cell(p) { var t = Scenes.app.text, j = Math.max(0, Math.min(t.lines.length - 1, Math.floor((p[1] - t.y + 11) / t.lh))); return [Math.max(0, Math.min(t.lines[j].length, Math.round((p[0] - t.x) / t.ch))), j]; }
  function look(p) { if (forced) return cursor.setShape(forced); if (drag) return; var r = hit(p); cursor.setShape(r ? r.cursor : 'arrow'); }
  stage.addEventListener('pointermove', function (e) {
    var p = at(e), A = Scenes.app;
    if (drag) {
      var dx = p[0] - drag.p[0], dy = p[1] - drag.p[1], b = stage.getBoundingClientRect();
      if (drag.id === 'title') A.win = { x: (drag.box[0] + dx) / b.width, y: (drag.box[1] + dy) / b.height };
      if (drag.id === 'split') A.split = Math.max(90, drag.split + dx);
      if (drag.id === 'east' || drag.id === 'corner') A.w = drag.box[2] + dx;
      if (drag.id === 'south' || drag.id === 'corner') A.h = drag.box[3] + dy;
      if (drag.id === 'map') A.map = { x: drag.map.x + dx, y: drag.map.y + dy };
      if (drag.id === 'text') A.sel = [drag.cell, cell(p)];
      paint();
    }
    look(p);
  }, true);
  stage.addEventListener('pointerdown', function (e) {
    var p = at(e), r = hit(p), A = Scenes.app; look(p);
    if (e.button) return;
    if (current === 'own' && !forced && !Scenes.image) return file.click();
    if (!r) return;
    if (r.id === 'target') { var ox = Math.floor(p[0]) - r.cx, oy = Math.floor(p[1]) - r.cy; $('hint').textContent = ox || oy ? 'Click registered ' + ox + ' px across, ' + oy + ' px down from the centre pixel.' : 'Exact hit on the centre pixel.'; }
    if (r.id === 'go') { A.count++; paint(); }
    if (/title|split|east|south|corner|map|text/.test(r.id)) {
      drag = { id: r.id, p: p, box: A.box, split: A.split, map: A.map, cell: r.id === 'text' ? cell(p) : null };
      if (r.id === 'text') { A.sel = null; paint(); }
      if (r.id === 'map' && !forced) cursor.setShape('grabbing');
      try { stage.setPointerCapture(e.pointerId); } catch (_) {}
    }
  }, true);
  addEventListener('pointerup', function (e) { if (drag) { drag = null; look(at(e)); } });
  stage.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  function load(f) { if (!f) return; var i = new Image(); i.onload = function () { Scenes.image = i; show('own'); }; i.src = URL.createObjectURL(f); }
  file.onchange = function () { load(file.files[0]); };
  stage.addEventListener('dragover', function (e) { e.preventDefault(); });
  stage.addEventListener('drop', function (e) { e.preventDefault(); load(e.dataTransfer.files[0]); });
  addEventListener('resize', paint);

  /* ---- controls ---- */
  var SL = [['intensity', 'Glitch intensity', 0, 2, 0.05], ['rgb', 'RGB separation', 0, 2, 0.05], ['frequency', 'Animation frequency', 0, 3, 0.1], ['distortionRadius', 'Distortion radius', 30, 200, 5]];
  var TG = [['trails', 'Movement trails'], ['clicks', 'Click effects'], ['distortion', 'Display tear'], ['reducedMotion', 'Reduced motion'], ['staticMode', 'Static mode']];
  $('presets').innerHTML = ['subtle', 'corrupted', 'unstable'].map(function (p) { return '<button type="button" id="p-' + p + '" data-p="' + p + '">' + p[0].toUpperCase() + p.slice(1) + '</button>'; }).join('');
  $('sizes').innerHTML = [32, 48, 64, 96, 128].map(function (n) { return '<button type="button" id="s-' + n + '" data-n="' + n + '">' + n + '</button>'; }).join('');
  $('sliders').innerHTML = SL.map(function (s) { return '<label for="c-' + s[0] + '">' + s[1] + '<output id="o-' + s[0] + '"></output><input type="range" id="c-' + s[0] + '" min="' + s[2] + '" max="' + s[3] + '" step="' + s[4] + '"></label>'; }).join('');
  $('toggles').innerHTML = TG.map(function (t) { return '<label><input type="checkbox" id="c-' + t[0] + '">' + t[1] + '</label>'; }).join('');
  function sync() {
    var o = cursor.o;
    SL.forEach(function (s) { $('c-' + s[0]).value = o[s[0]]; $('o-' + s[0]).textContent = s[0] === 'distortionRadius' ? o[s[0]] + ' px' : Math.round(o[s[0]] * 100) + '%'; });
    TG.forEach(function (t) { $('c-' + t[0]).checked = o[t[0]]; });
    document.querySelectorAll('#presets button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.p === o.preset); });
    document.querySelectorAll('#sizes button').forEach(function (b) { b.setAttribute('aria-pressed', +b.dataset.n === o.size); });
  }
  function change(over) { cursor.set(over); sync(); strip(); }
  $('presets').onclick = function (e) { if (e.target.dataset.p) change({ preset: e.target.dataset.p }); };
  $('sizes').onclick = function (e) { if (e.target.dataset.n) change({ size: +e.target.dataset.n }); };
  SL.forEach(function (s) { $('c-' + s[0]).oninput = function () { var q = {}; q[s[0]] = +this.value; change(q); }; });
  TG.forEach(function (t) { $('c-' + t[0]).onchange = function () { var q = {}; q[t[0]] = this.checked; change(q); }; });
  $('copy').onclick = function () {
    // Changed artwork settings no longer match a shipped preset, so mark them for `npm run build -- --config`.
    var o = Object.assign({}, cursor.o), P = Glitch.PRESETS[o.preset]; delete o.source;
    if (o.intensity !== P.intensity || o.rgb !== P.rgb || o.frequency !== P.frequency) o.preset = 'custom';
    var s = JSON.stringify(o, null, 2), ok = function () { $('copied').textContent = 'Copied. Save it as glitch.config.json.'; };
    var no = function () { $('copied').textContent = s; };
    if (navigator.clipboard) navigator.clipboard.writeText(s).then(ok, no); else no();
  };

  /* ---- collection ---- */
  function cellCanvas(shape, N, fx, scale, mark) {
    var c = document.createElement('canvas'), z = scale || 1, m, f;
    if (shape === 'busy' || shape === 'work') { m = FX.loader(shape, N, cursor.o, 0, true).model; } else m = Glitch.build(shape, N);
    f = fx || FX.rest(cursor.o);
    var t = document.createElement('canvas'); t.width = t.height = N; Glitch.render(t.getContext('2d'), m, f, 0, 0, 0);
    c.width = c.height = N * z; var x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(t, 0, 0, N * z, N * z);
    if (mark) { x.strokeStyle = '#d80f43'; x.lineWidth = 2; x.strokeRect(m.hot[0] * z - 1, m.hot[1] * z - 1, z + 2, z + 2); }
    return c;
  }
  var auto = [['', 'Auto']].concat(Object.keys(NAMES).map(function (k) { return [k, NAMES[k]]; }));
  auto.forEach(function (q) {
    var b = document.createElement('button'); b.type = 'button'; b.id = 'shape-' + (q[0] || 'auto'); b.dataset.shape = q[0]; b.setAttribute('aria-pressed', !q[0]);
    var c = cellCanvas(q[0] || 'arrow', 128); b.append(c, q[1]); $('shapes').append(b);
    b.onclick = function () { forced = q[0] || null; cursor.setShape(forced || 'arrow'); $('shapes').querySelectorAll('button').forEach(function (n) { n.setAttribute('aria-pressed', n === b); }); strip(); };
  });

  /* ---- frame strip ---- */
  var AN = { idle: ['Idle glitch', 4], down: ['Left button down', 3], up: ['Left button release', 3], right: ['Right click', 6], denied: ['Interrupted signal', 5], move: ['Fast movement', 3], drag: ['Dragging', 4], loader: ['Loading loop', 24], morph: ['Shape change to hand', 3] };
  $('anim').innerHTML = Object.keys(AN).map(function (k) { return '<option value="' + k + '">' + AN[k][0] + '</option>'; }).join(''); $('anim').value = 'down';
  $('fsize').innerHTML = [32, 48, 64, 96, 128].map(function (n) { return '<option value="' + n + '">' + n + ' px</option>'; }).join(''); $('fsize').value = 48;
  function strip() {
    var k = $('anim').value, N = +$('fsize').value, o = cursor.o, shape = forced && forced !== 'busy' && forced !== 'work' ? forced : 'arrow', z = Math.max(1, Math.round(192 / N)), el = $('strip'); el.textContent = '';
    for (var i = 0; i < AN[k][1]; i++) {
      var c, m = Glitch.build(shape, N);
      if (k === 'loader') { var L = FX.loader(forced === 'work' ? 'work' : 'busy', N, o, i); c = document.createElement('canvas'); m = L.model; }
      if (k === 'loader' || k === 'morph') {
        var t = document.createElement('canvas'); t.width = t.height = N; if (k === 'morph') Glitch.morph(t.getContext('2d'), Glitch.build('arrow', N), Glitch.build('hand', N), o, i, 3, 0, 0, 0); else Glitch.render(t.getContext('2d'), L.model, L.fx, 0, 0, 0);
        c = document.createElement('canvas'); c.width = c.height = N * z; var x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(t, 0, 0, N * z, N * z);
      } else c = cellCanvas(shape, N, k === 'move' ? FX.move(m, o, [0.3, 0.6, 1][i], 1) : k === 'drag' ? FX.drag(m, o, i / 3, 1, i + 1) : FX[k](m, o, i, 2), z, true);
      var f = document.createElement('figure'), cap = document.createElement('figcaption'); cap.textContent = Math.round(i * (k === 'loader' ? 50 : FX.STEP)) + ' ms'; f.append(c, cap); el.append(f);
    }
    $('tip').textContent = k === 'loader' || k === 'morph' ? '' : 'Click pixel ' + Glitch.build(shape, N).hot.join(', ') + ' in every frame';
  }
  $('anim').onchange = $('fsize').onchange = strip;

  /* ---- actual size matrix: 1 canvas px = 1 device px ---- */
  function matrix() {
    var d = devicePixelRatio || 1, S = [32, 48, 64, 96, 128], names = Object.keys(NAMES), gap = 10, w = names.length * 0, x, el = $('matrix'); el.textContent = '';
    S.forEach(function (n) {
      var c = document.createElement('canvas'), W = names.length * (n + gap) + gap, H = n + 2 * gap;
      c.width = W; c.height = H * 3; c.style.width = W / d + 'px'; c.style.height = H * 3 / d + 'px'; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'All cursors at ' + n + ' pixels on white, grey and black');
      x = c.getContext('2d');
      ['#ffffff', '#8a8b8f', '#000000'].forEach(function (bg, j) { x.fillStyle = bg; x.fillRect(0, j * H, W, H); names.forEach(function (s, i) { x.drawImage(cellCanvas(s, n), gap + i * (n + gap), j * H + gap); }); });
      var p = document.createElement('p'); p.textContent = n + ' px'; p.style.margin = '14px 0 4px'; el.append(p, c);
    });
  }

  $('support-rows').innerHTML = [
    ['Resting artwork, 5 sizes, exact hotspots', 'Yes', 'Yes'], ['Idle glitch', 'Three baked glitches on a loop of about 14 seconds', 'Random every 3 to 7 seconds'], ['Loading and unavailable animation', 'Yes', 'Yes'],
    ['Left and right click reactions', 'No, Windows cursor files cannot see clicks', 'Yes'], ['Velocity trails and RGB split', 'No', 'Yes'], ['Dragging instability', 'No', 'Yes'], ['Transition between shapes', 'No, Windows swaps instantly', 'Yes'],
    ['Tear through the display', 'Simulated inside the artwork', 'Yes. On Windows it copies one small area once per click, in memory only']
  ].map(function (r) { return '<tr><td>' + r.join('</td><td>') + '</td></tr>'; }).join('');

  sync(); show('photo'); strip(); matrix();
  // Open mid-use: park the cursor on the stage until the real pointer arrives.
  var b = stage.getBoundingClientRect(); cursor.x = Math.round(b.width * 0.46); cursor.y = Math.round(b.height * 0.36); cursor.inside = true; cursor.lastMove = 0; cursor.wake();
})();
