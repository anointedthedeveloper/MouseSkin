/*
 * GLITCH.exe - web runtime. Needs glitch-core.js.
 *
 *   var cursor = new GlitchCursor(element, { preset: 'corrupted', size: 48 });
 *   cursor.setShape('hand');            // or null to resolve from the element under the pointer
 *   cursor.set({ intensity: 1.4 });
 *   cursor.destroy();
 *
 * options.source: optional () => canvas with the pixels behind the cursor (same CSS box as the
 * element). It enables the display tear. Without it every other effect still works.
 *
 * Nothing runs while the cursor rests: the frame loop stops as soon as the last effect ends.
 */
(function (root) {
  'use strict';
  var G = root.Glitch, FX = G.FX;
  var LENGTH = { idle: 4, down: 1e9, up: 3, right: 6, denied: 5, morph: 3 };
  var NATIVE = { pointer: 'hand', text: 'ibeam', 'vertical-text': 'ibeam', wait: 'busy', progress: 'work', help: 'help', crosshair: 'cross', 'not-allowed': 'no', 'no-drop': 'no', move: 'move', 'all-scroll': 'move', 'ns-resize': 'ns', 'row-resize': 'ns', 'n-resize': 'ns', 's-resize': 'ns', 'ew-resize': 'ew', 'col-resize': 'ew', 'e-resize': 'ew', 'w-resize': 'ew', 'nwse-resize': 'nwse', 'nw-resize': 'nwse', 'se-resize': 'nwse', 'nesw-resize': 'nesw', 'ne-resize': 'nesw', 'sw-resize': 'nesw', grab: 'grab', grabbing: 'grabbing' };

  function GlitchCursor(host, options) {
    options = options || {};
    var self = this;
    this.host = host; this.source = options.source || null;
    this.o = G.settings(options);
    this.canvas = document.createElement('canvas');
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483000';
    if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
    host.appendChild(this.canvas);
    this.x = this.y = 0; this.inside = false; this.forced = null; this.shape = 'arrow';
    this.trail = []; this.v = 0; this.vx = 0; this.seed = 1; this.anim = null; this.tear = null; this.pressed = false; this.dragging = false;
    this.sprites = {}; this.raf = 0; this.dirty = null; this.stats = { frames: 0, ms: 0 };
    this.style = document.createElement('style');
    host.setAttribute('data-glitch-cursor', '');
    this.style.textContent = '[data-glitch-cursor],[data-glitch-cursor] *{cursor:none!important}';
    document.head.appendChild(this.style);

    this.on = [
      [host, 'pointermove', function (e) { self.move(e); }], [host, 'pointerenter', function (e) { self.inside = true; self.move(e); }],
      [host, 'pointerleave', function () { self.inside = false; self.trail = []; self.wake(); }],
      [host, 'pointerdown', function (e) { self.move(e); self.down(e.button); }], [root, 'pointerup', function (e) { self.up(e.button); }],
      [root, 'pointercancel', function () { self.up(0); }], [root, 'resize', function () { self.resize(); }]
    ];
    this.on.forEach(function (q) { q[0].addEventListener(q[1], q[2]); });
    this.resize(); this.schedule();
  }

  var P = GlitchCursor.prototype;

  P.resize = function () {
    this.dpr = root.devicePixelRatio || 1;
    var b = this.host.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.round(b.width * this.dpr)); this.canvas.height = Math.max(1, Math.round(b.height * this.dpr));
    this.sprites = {}; this.dirty = null; this.wake();
  };
  P.set = function (over) { this.o = G.settings(Object.assign({}, this.o, over.preset ? G.PRESETS[over.preset] : {}, over)); this.sprites = {}; this.schedule(); this.wake(); };
  P.calm = function () { return this.o.staticMode || this.o.reducedMotion; };
  P.px = function () { return Math.max(16, Math.round(this.o.size * this.dpr)); };

  // Random 3-7 s gap at frequency 1
  P.schedule = function () {
    var self = this; clearTimeout(this.timer);
    if (this.calm() || !this.o.frequency) return;
    this.timer = setTimeout(function () { if (self.inside && !self.anim && !self.pressed && !document.hidden) self.play(self.shape === 'no' ? 'denied' : 'idle'); self.schedule(); }, (3000 + Math.random() * 4000) / this.o.frequency);
  };
  P.play = function (kind, extra) { this.anim = Object.assign({ kind: kind, t: performance.now(), seed: ++this.seed }, extra); this.wake(); };

  P.setShape = function (name) { this.forced = name; this.resolve(null); };
  P.resolve = function (e) {
    var name = this.forced;
    if (!name && e) {
      var el = e.target.closest ? e.target.closest('[data-cursor]') : null;
      name = el ? el.getAttribute('data-cursor') : null;
      if (!name && e.target.matches) {
        // 'cursor: none' hides the authored value, so lift it for one lookup only when the element changed.
        if (this.last !== e.target) { this.style.disabled = true; this.lastCss = getComputedStyle(e.target).cursor; this.style.disabled = false; this.last = e.target; }
        name = NATIVE[this.lastCss] || (e.target.matches('input:not([type=button]):not([type=checkbox]):not([type=range]),textarea') ? 'ibeam' : 'arrow');
      }
    }
    name = G.SHAPES.indexOf(name) >= 0 ? name : 'arrow';
    if (name === this.shape) return;
    var from = this.shape; this.shape = name;
    if (!this.calm() && this.inside && !this.pressed && from !== 'busy' && name !== 'busy') this.play('morph', { from: from });
    else { this.anim = this.pressed ? this.anim : null; this.wake(); }
  };

  P.move = function (e) {
    var b = this.host.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, now = performance.now(), dt = Math.max(1, now - (this.lastMove || now - 16));
    var dx = x - this.x, dy = y - this.y, speed = Math.hypot(dx, dy) / dt;           // CSS px per ms
    this.inside = true;
    if (e.type === 'pointermove') {
      var v = Math.max(0, Math.min(1, (speed - 0.6) / 2.8));                          // clean below 600 px/s
      this.v = this.v * 0.5 + v * 0.5;
      if (Math.abs(dx) > 1) this.vx = dx < 0 ? -1 : 1;
      this.trail.push({ x: this.x, y: this.y, t: now, v: this.v }); if (this.trail.length > 10) this.trail.shift();
      if (this.pressed && Math.hypot(x - this.px0, y - this.py0) > 4) this.dragging = true;
    }
    this.x = x; this.y = y; this.lastMove = now;
    this.resolve(e); this.wake();
  };
  P.down = function (button) {
    this.px0 = this.x; this.py0 = this.y; this.pressed = button === 0; this.dragging = false;
    if (!this.o.clicks || this.o.staticMode) return this.wake();
    if (button === 2) { if (!this.calm()) { this.play('right'); this.rip(); } } else if (button === 0) { this.play('down'); this.rip(); }
  };
  P.up = function (button) {
    if (button === 0 && this.pressed) {
      this.pressed = this.dragging = false;
      if (this.o.clicks && !this.o.staticMode) {
        // A tap shorter than two steps still shows the press before it snaps back.
        var left = this.anim && this.anim.kind === 'down' ? 2 * FX.STEP - (performance.now() - this.anim.t) : 0, self = this;
        if (left > 0) setTimeout(function () { if (!self.pressed) self.play('up'); }, left); else this.play('up');
      }
    }
    this.wake();
  };
  P.rip = function () { if (this.o.distortion && this.source && !this.calm()) this.tear = { t: performance.now(), seed: this.seed, x: this.x, y: this.y }; };

  P.wake = function () { var self = this; if (!this.raf) this.raf = requestAnimationFrame(function (t) { self.raf = 0; self.frame(performance.now()); }); };

  P.sprite = function (key, make) { return this.sprites[key] || (this.sprites[key] = make()); };
  P.ghost = function (color) {
    var self = this, N = this.px();
    return this.sprite(this.shape + color, function () {
      var c = document.createElement('canvas'); c.width = c.height = N; var x = c.getContext('2d');
      G.render(x, self.model(N), Object.assign(FX.rest(self.o), { rgb: 0, detail: false }), 0, 0, 0);
      x.globalCompositeOperation = 'source-in'; x.fillStyle = G.COLOR[color]; x.fillRect(0, 0, N, N);
      x.globalCompositeOperation = 'destination-out';
      var h = Math.max(1, Math.round(N / 22)); for (var y = color === 'cyan' ? 0 : h; y < N; y += 3 * h) x.fillRect(0, y, N, h);
      return c;
    });
  };
  P.model = function (N) { return this.shape === 'busy' || this.shape === 'work' ? FX.loader(this.shape, N, this.o, 0, true).model : G.build(this.shape, N); };

  // Copies strips of the scene back over itself, displaced and split into red / cyan+blue light.
  P.drawTear = function (x, now) {
    var step = Math.floor((now - this.tear.t) / FX.STEP), src = this.source && this.source(), d = this.dpr, k = Math.min(1.6, this.o.intensity);
    var list = FX.strips(this.o.distortionRadius * d, this.px(), k, step, this.tear.seed);
    if (!list.length || !src) { this.tear = null; return null; }
    var hx = Math.round(this.tear.x * d), hy = Math.round(this.tear.y * d), W = this.canvas.width, q = src.width / W;
    var tmp = this.sprite('tmp', function () { return document.createElement('canvas'); }), t = tmp.getContext('2d');
    list.forEach(function (s) {
      var w = s.x1 - s.x0, left = hx + s.x0;
      tmp.width = w; tmp.height = s.h * 2;
      [[s.split, '#ff0000', 0], [-s.split, '#00ffff', s.h]].forEach(function (c) {
        t.globalCompositeOperation = 'source-over'; t.drawImage(src, (left - s.dx - c[0]) * q, (hy + s.y) * q, w * q, s.h * q, 0, c[2], w, s.h);
        t.globalCompositeOperation = 'multiply'; t.fillStyle = c[1]; t.fillRect(0, c[2], w, s.h);
      });
      x.globalCompositeOperation = 'source-over'; x.fillStyle = '#000'; x.fillRect(left, hy + s.y, w, s.h);
      x.globalCompositeOperation = 'lighter';
      x.drawImage(tmp, 0, 0, w, s.h, left, hy + s.y, w, s.h); x.drawImage(tmp, 0, s.h, w, s.h, left, hy + s.y, w, s.h);
      x.globalCompositeOperation = 'source-over';
      if (s.line) { x.fillStyle = G.COLOR.white; x.fillRect(left, hy + s.y, w, Math.max(1, Math.round(d))); }
    });
    var R = Math.ceil(this.o.distortionRadius * d * 1.4);
    return [hx - R, hy - 4, 2 * R, Math.ceil(this.px() + R * 0.8)];
  };

  P.frame = function (now) {
    var x = this.canvas.getContext('2d'), o = this.o, N = this.px(), M = Math.ceil(N * 0.6), box = [], t0 = performance.now(), more = false;
    if (this.dirty) this.dirty.forEach(function (d) { x.clearRect(d[0], d[1], d[2], d[3]); });
    this.dirty = null;
    if (!this.inside) return;
    var X = Math.floor(this.x * this.dpr), Y = Math.floor(this.y * this.dpr), self = this;
    if (now - this.lastMove > 40) this.v *= 0.5; if (this.v < 0.02) this.v = 0;

    if (this.tear) { var r = this.drawTear(x, now); if (r) { box.push(r); more = true; } }

    var loader = this.shape === 'busy' || this.shape === 'work', m, fx, hot = this.model(N).hot;
    if (o.trails && !this.calm()) {
      this.trail = this.trail.filter(function (p) { return now - p.t < 90; });
      this.trail.forEach(function (p, i) {
        more = true; if (p.v < 0.12) return;
        var a = 0.62 * (1 - (now - p.t) / 90) * p.v, gx = Math.round(p.x * self.dpr) - hot[0], gy = Math.round(p.y * self.dpr) - hot[1];
        x.globalAlpha = a; x.drawImage(self.ghost(i % 2 ? 'red' : 'cyan'), gx, gy); x.globalAlpha = 1; box.push([gx - 1, gy - 1, N + 2, N + 2]);
      });
    } else this.trail = [];

    var ox = X - hot[0], oy = Y - hot[1], a = this.anim, step = a ? Math.floor((now - a.t) / FX.STEP) : 0;
    if (a && step >= LENGTH[a.kind]) { a = this.anim = null; }
    if (a) more = more || a.kind !== 'down' || step < 3;

    if (loader) {
      var frames = FX.LOADER, i = Math.floor(now / 50), lap = Math.floor(i / frames), L = FX.loader(this.shape, N, o, o.staticMode ? 0 : i % frames, this.calm() || lap % 3 !== 2);
      m = L.model; fx = L.fx; more = more || !o.staticMode;
    } else {
      m = G.build(this.shape, N);
      if (o.staticMode) fx = FX.rest(o);
      else if (o.reducedMotion) { fx = this.pressed && o.clicks ? FX.held(m, o) : FX.rest(o); if (a && a.kind !== 'down') this.anim = null; }
      else if (a && a.kind === 'morph') fx = null;
      else if (this.dragging && !(a && a.kind === 'up')) { fx = FX.drag(m, o, this.v, this.vx, Math.floor(now / 60) % (this.v ? 97 : 1)); more = more || this.v > 0; }
      else if (a) fx = FX[a.kind](m, o, step, a.seed);
      else if (this.v > 0.05) { fx = FX.move(m, o, this.v, this.vx); more = true; }
    }
    if (a && a.kind === 'morph' && !loader) {
      var from = G.SHAPES.indexOf(a.from) < 0 || a.from === 'work' ? m : G.build(a.from, N);
      G.morph(x, from, m, o, step, a.seed, ox, oy, M);
    } else if (!fx) {
      var rest = this.sprite(this.shape + 'rest', function () { var c = document.createElement('canvas'); c.width = c.height = N + 2 * M; G.render(c.getContext('2d'), m, FX.rest(o), M, M, M); return c; });
      x.drawImage(rest, ox - M, oy - M);
    } else G.render(x, m, fx, ox, oy, M);
    box.push([ox - 2 * M, oy - 2 * M, N + 4 * M, N + 4 * M]);

    this.dirty = box; this.stats.frames++; this.stats.ms = this.stats.ms * 0.9 + (performance.now() - t0) * 0.1;
    if (this.onframe) this.onframe(m, X - ox, Y - oy);
    if (more) this.wake();
  };
  P.destroy = function () {
    clearTimeout(this.timer); cancelAnimationFrame(this.raf);
    this.on.forEach(function (q) { q[0].removeEventListener(q[1], q[2]); });
    this.canvas.remove(); this.style.remove(); this.host.removeAttribute('data-glitch-cursor');
  };

  root.GlitchCursor = GlitchCursor;
})(window);
