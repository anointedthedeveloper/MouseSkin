/*
 * GLITCH.exe - core renderer
 *
 * Single source of truth for the artwork and every animation. The same file is
 * used by the asset builder (Node), the preview and the web runtime (browser).
 *
 *   geometry   build(shape, size, opts) -> polygons in device pixels
 *   animation  FX.*                     -> plain "fx" objects, no drawing
 *   drawing    render(ctx, model, fx)
 *
 * Shapes are authored on a 128-unit grid and snapped to whole device pixels at
 * the requested size, so a 32 px cursor is hinted rather than downscaled.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Glitch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var COLOR = { ink: '#080A10', white: '#F8F8F5', black: '#000000', cyan: '#00F0FF', red: '#FF2457', dim: '#5C606B' };

  var DEFAULTS = {
    preset: 'corrupted',
    size: 48,                // logical px
    intensity: 1,            // displacement strength
    rgb: 1,                  // channel separation strength
    frequency: 1,            // 1 = one idle glitch every 3-7 s
    trails: true,
    clicks: true,
    distortion: true,
    distortionRadius: 90,    // logical px
    reducedMotion: false,
    staticMode: false
  };

  var PRESETS = {
    subtle:    { intensity: 0.55, rgb: 0.7, frequency: 0.6, distortionRadius: 60 },
    corrupted: { intensity: 1,    rgb: 1,   frequency: 1,   distortionRadius: 90 },
    unstable:  { intensity: 1.7,  rgb: 1.6, frequency: 1.7, distortionRadius: 130 }
  };

  function settings(over) {
    over = over || {};
    var preset = PRESETS[over.preset] ? over.preset : DEFAULTS.preset;
    return Object.assign({}, DEFAULTS, PRESETS[preset], over, { preset: preset });
  }

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  /* ------------------------------------------------------------ geometry */

  // Grid: turns 128-unit coordinates into hinted device pixels.
  function Grid(N) {
    var s = N / 128, c = N / 2 + 0.5;
    return {
      N: N, s: s, c: c,
      r: function (u) { return Math.round(u * s); },
      // Half-extent around the centre of the hotspot pixel. Always x.5, so
      // centred cursors have odd widths and are symmetric about that pixel.
      h: function (u) { return Math.max(0.5, Math.round(u * s - 0.5) + 0.5); }
    };
  }

  function snap(g, pts) { return pts.map(function (p) { return [g.r(p[0]), g.r(p[1])]; }); }
  function centred(g, pts) {   // pts already in px relative to the hotspot pixel
    return pts.map(function (p) { return [g.c + p[0], g.c + p[1]]; });
  }
  function arc(cx, cy, r, a0, a1, n) {
    var out = [];
    for (var i = 0; i <= n; i++) {
      var a = a0 + (a1 - a0) * i / n;
      out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    return out;
  }
  function rect(x0, y0, x1, y1) { return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]; }

  function arrowPoly(g, ox, oy, k) {
    var P = [[0, 0], [64, 64], [39, 64], [51, 88], [36.5, 96], [22.5, 68.5], [0, 84]];
    var x0 = g.r(ox), y0 = g.r(oy);
    var pts = P.map(function (p) { return [Math.round(p[0] * k * g.s), Math.round(p[1] * k * g.s)]; });
    pts[1][1] = pts[1][0]; pts[2][1] = pts[1][0];           // keep the edge at exactly 45 degrees
    return pts.map(function (p) { return [x0 + p[0], y0 + p[1]]; });
  }

  // Row of fingers, left to right, as rounded tops.
  function fingerTops(g, list) {
    var out = [];
    list.forEach(function (f) {
      var x0 = g.r(f[0]), x1 = g.r(f[1]), y = g.r(f[2]), r = (x1 - x0) / 2;
      out = out.concat(arc(x0 + r, y + r, r, Math.PI, 2 * Math.PI, 12));
    });
    return out;
  }
  function round(p0, corner, p1) {      // quadratic corner
    var out = [];
    for (var i = 0; i <= 8; i++) {
      var t = i / 8, m = 1 - t;
      out.push([m * m * p0[0] + 2 * m * t * corner[0] + t * t * p1[0],
                m * m * p0[1] + 2 * m * t * corner[1] + t * t * p1[1]]);
    }
    return out;
  }

  // Every builder returns:
  //   hot    [x, y] hotspot pixel
  //   parts  [{ p: [polygon...], solid }]  even-odd polygons, solid = no ink core
  //   cuts   white detail polygons drawn over the ink
  //   bands  resting RGB slabs [colour, y0, y1] in units
  //   tear   resting tear { y, dx } in units, or null
  //   play   [y0, y1] ranges in units that animation may displace. The hotspot is
  //          never inside one.
  //   frags  resting pixel fragments [x, y, w, h, colour] in units
  var SHAPES = {
    arrow: function (g) {
      return {
        hot: [g.r(20), g.r(8)], parts: [{ p: [arrowPoly(g, 20, 8, 1)] }],
        bands: [['cyan', 36, 50], ['cyan', 66, 78], ['red', 24, 38], ['red', 53, 65], ['red', 72, 80], ['red', 81, 104], ['cyan', 80, 84], ['cyan', 97, 103]],
        tear: { y: 79, dx: 3 }, play: [[44, 112]],
        frags: [[8, 80, 7, 3, 'cyan'], [14, 86, 5, 3, 'cyan'], [82, 79, 7, 3, 'red'], [76, 85, 5, 3, 'red']]
      };
    },
    help: function (g) {
      var u = stroke(g.N), x = g.r(g.N === 48 ? 90 : 82), y = g.r(68);
      function q(a) { return a.map(function (p) { return [x + p[0] * u, y + p[1] * u]; }); }
      return {
        hot: [g.r(12), g.r(8)],
        parts: [{ p: [arrowPoly(g, 12, 8, 0.86)] },
                { solid: true, p: [q([[0, 0], [8, 0], [8, 7], [5, 7], [5, 9], [3, 9], [3, 5], [6, 5], [6, 2], [2, 2], [2, 3], [0, 3]]), q(rect(3, 10, 5, 12))] }],
        bands: [['cyan', 30, 42], ['red', 24, 36], ['cyan', 62, 72], ['red', 78, 90], ['cyan', 94, 106]],
        tear: { y: 80, dx: 3 }, play: [[42, 116]], frags: []
      };
    },
    work: function (g, a) {
      var parts = [{ p: [arrowPoly(g, 12, 8, 0.86)] }];
      (g.N < 64 ? pixels(g, g.r(84), g.r(76), a) : ring(g, g.r(98), g.r(92), 23, 11, 8, a, true)).forEach(function (p) { parts.push(p); });
      return {
        hot: [g.r(12), g.r(8)], parts: parts,
        bands: [['cyan', 30, 42], ['red', 24, 36], ['cyan', 66, 74], ['red', 76, 90]],
        tear: null, play: [[42, 116]], frags: []
      };
    },
    busy: function (g, a) {
      return {
        hot: [g.N / 2, g.N / 2], parts: ring(g, g.c, g.c, 53, 27, g.N < 48 ? 8 : 12, a, false),
        bands: [['cyan', 12, 34], ['red', 20, 44], ['cyan', 58, 76], ['red', 66, 84], ['cyan', 92, 104], ['red', 98, 116]],
        tear: null, play: [[10, 46], [82, 118]],
        frags: [[6, 96, 6, 3, 'cyan'], [114, 94, 7, 3, 'red']]
      };
    },
    cross: function (g) {
      var L = g.h(54), i = g.h(18), w = g.h(5.8), d = g.h(2.4);
      function arm(rot) {
        return centred(g, [[-w, -L], [w, -L], [w, -i], [-w, -i]].map(function (p) {
          return rot === 0 ? p : rot === 1 ? [-p[1], p[0]] : rot === 2 ? [-p[0], -p[1]] : [p[1], -p[0]];
        }));
      }
      return {
        hot: [g.N / 2, g.N / 2],
        parts: [{ p: [arm(0), arm(1), arm(2), arm(3)] }, { solid: true, p: [centred(g, rect(-d, -d, d, d))] }],
        bands: [['cyan', 16, 28], ['red', 30, 42], ['cyan', 84, 94], ['red', 98, 110]],
        tear: { y: 100, dx: 3 }, play: [[8, 48], [80, 120]], frags: [[50, 102, 5, 3, 'cyan'], [76, 98, 5, 3, 'red']]
      };
    },
    ibeam: function (g) {
      var H = g.h(46), W = g.h(23), w = g.h(6), t = Math.max(3, g.r(15));
      return {
        hot: [g.N / 2, g.N / 2],
        parts: [{ p: [centred(g, [[-W, -H], [W, -H], [W, -H + t], [w, -H + t], [w, H - t], [W, H - t], [W, H], [-W, H], [-W, H - t], [-w, H - t], [-w, -H + t], [-W, -H + t]])] }],
        bands: [['cyan', 18, 27], ['red', 18, 27], ['cyan', 42, 50], ['red', 78, 88], ['cyan', 98, 110], ['red', 98, 110]],
        tear: { y: 95, dx: 2 }, play: [[12, 40], [90, 116]], frags: [], quiet: true
      };
    },
    pen: function (g) {
      var q = Math.SQRT1_2, x0 = g.r(18), y0 = g.r(110);
      function at(a, n) { return [x0 + (a * q + n * q) * g.s, y0 + (-a * q + n * q) * g.s]; }
      return {
        hot: [g.r(18), g.r(110) - 1],
        parts: [{ p: [[at(0, 0), at(30, -14), at(120, -14), at(120, 14), at(30, 14)]] }],
        cuts: [[at(30, -14), at(34, -14), at(34, 14), at(30, 14)], [at(98, -14), at(102, -14), at(102, 14), at(98, 14)]],
        bands: [['cyan', 24, 38], ['red', 36, 50], ['cyan', 54, 66], ['red', 64, 76]],
        tear: { y: 48, dx: 3, up: true }, play: [[12, 74]], tipDown: true, frags: [[48, 38, 6, 3, 'cyan'], [106, 58, 7, 3, 'red']]
      };
    },
    no: function (g) {
      var R = g.h(50), r = R - Math.max(4, g.r(17)), b = Math.max(1.8, 8.6 * g.s), c = g.c, n = 72;
      var half = Math.acos(b / r), A = -Math.PI / 4;       // chord normals point up-right / down-left
      return {
        hot: [g.N / 2, g.N / 2],
        parts: [{ p: [arc(c, c, R, 0, 2 * Math.PI, 96).slice(0, 96), arc(c, c, r, A - half, A + half, n), arc(c, c, r, A + Math.PI - half, A + Math.PI + half, n)] }],
        bands: [['cyan', 26, 38], ['red', 18, 40], ['red', 48, 62], ['cyan', 70, 84], ['red', 74, 90], ['red', 94, 112], ['cyan', 100, 110]],
        tear: { y: 90, dx: 3 }, play: [[8, 48], [80, 120]], redBoost: 1.7, fine: true,
        frags: [[2, 90, 6, 3, 'cyan'], [119, 88, 7, 3, 'red'], [115, 95, 6, 3, 'red']]
      };
    },
    ns: function (g) { return resize(g, true); },
    ew: function (g) { return resize(g, false); },
    nwse: function (g) { return diagonal(g, 1); },
    nesw: function (g) { return diagonal(g, -1); },
    move: function (g) {
      var L = g.h(56), d = g.r(20), w = g.h(20), s = g.h(6), q = [];
      [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(function (v) {
        var nx = -v[1], ny = v[0];
        [[L, 0], [L - d, w], [L - d, s], [s, s]].forEach(function (p, i) {
          if (i === 0) q.push([L - d, -s], [L - d, -w]);
          q.push(p);
        });
        q.splice(-6).forEach(function (p) { q.push([v[0] * p[0] + nx * p[1], v[1] * p[0] + ny * p[1]]); });
      });
      return {
        hot: [g.N / 2, g.N / 2], parts: [{ p: [centred(g, q)] }],
        bands: [['cyan', 12, 24], ['red', 20, 34], ['cyan', 50, 62], ['red', 66, 80], ['cyan', 96, 106], ['red', 102, 116]],
        tear: { y: 96, dx: 3 }, play: [[8, 48], [80, 120]], frags: [[36, 98, 6, 3, 'cyan'], [86, 104, 6, 3, 'red']]
      };
    },
    up: function (g) {
      var top = g.r(8), w = g.h(30), d = g.r(36), s = g.h(9), bot = g.r(112), c = g.c;
      return {
        hot: [g.N / 2, top],
        parts: [{ p: [[[c, top], [c + w, top + d], [c + s, top + d], [c + s, bot], [c - s, bot], [c - s, top + d], [c - w, top + d]]] }],
        bands: [['cyan', 30, 42], ['red', 24, 34], ['cyan', 58, 68], ['red', 70, 82], ['cyan', 90, 102], ['red', 96, 112]],
        tear: { y: 86, dx: 3 }, play: [[44, 120]], frags: [[42, 88, 6, 3, 'cyan'], [82, 84, 7, 3, 'red']]
      };
    },
    hand: function (g) {
      var f = [[40, 60, 8], [60, 72, 32], [72, 84, 36], [84, 100, 40]];
      var o = fingerTops(g, f), p = snap(g, [[100, 76], [92, 98], [92, 108], [82, 108], [54, 108], [44, 108], [44, 98], [22, 68], [16, 56], [18, 46], [28, 46], [40, 58]]);
      o = o.concat([p[0]], round(p[1], p[2], p[3]), round(p[4], p[5], p[6]), round(p[7], p[8], [p[9][0], p[9][1]]), round(p[9], [p[9][0] + 2 * g.s, g.r(42)], p[10]), [p[11]]);
      var w = stroke(g.N);
      return {
        hot: [Math.floor((g.r(40) + g.r(60)) / 2), g.r(8)], parts: [{ p: [o] }],
        cuts: [rect(g.r(40), g.r(48), g.r(40) + w, g.r(68)), rect(g.r(60) - w, g.r(30), g.r(60), g.r(56)), rect(g.r(72) - w, g.r(40), g.r(72), g.r(58)), rect(g.r(84) - w, g.r(44), g.r(84), g.r(60))],
        bands: [['cyan', 14, 22], ['cyan', 32, 42], ['cyan', 50, 58], ['cyan', 74, 82], ['cyan', 88, 100], ['red', 15, 26], ['red', 40, 58], ['red', 64, 72], ['red', 88, 100]],
        tear: { y: 86, dx: 2 }, play: [[44, 114]], frags: [[22, 86, 6, 3, 'cyan'], [28, 91, 7, 3, 'cyan'], [106, 86, 6, 3, 'red'], [100, 91, 6, 3, 'red']]
      };
    },
    grab: function (g) { return palm(g, [[34, 50, 26], [50, 66, 16], [66, 82, 20], [82, 98, 32]], 58, false); },
    grabbing: function (g) { return palm(g, [[32, 48, 44], [48, 64, 38], [64, 80, 40], [80, 96, 46]], 62, true); },
    pin: function (g) {
      var cx = g.r(98) + 0.5, r = g.h(15), cy = g.r(82) + 0.5, tip = g.r(120), i = g.h(5);
      var body = arc(cx, cy, r, Math.PI * 0.85, Math.PI * 2.15, 28).concat([[cx, tip]]);
      return badge(g, [{ p: [body] }, { solid: true, p: [rect(cx - i, cy - i, cx + i, cy + i)] }]);
    },
    person: function (g) {
      var cx = g.r(96) + 0.5, r = g.h(10), cy = g.r(78) + 0.5, W = g.h(17), t = g.r(95), b = g.r(118), k = g.r(8);
      return badge(g, [{ p: [arc(cx, cy, r, 0, 2 * Math.PI, 40).slice(0, 40)] },
        { p: [[[cx - W + k, t], [cx + W - k, t], [cx + W, t + k], [cx + W, b], [cx - W, b], [cx - W, t + k]]] }]);
    }
  };

  function badge(g, extra) {
    return {
      hot: [g.r(12), g.r(8)], parts: [{ p: [arrowPoly(g, 12, 8, 0.86)] }].concat(extra),
      bands: [['cyan', 30, 42], ['red', 24, 36], ['cyan', 68, 78], ['red', 74, 88], ['cyan', 96, 108], ['red', 102, 114]],
      tear: { y: 94, dx: 3 }, play: [[42, 122]], frags: []
    };
  }
  function palm(g, f, cut, closed) {
    var o = fingerTops(g, f), w = stroke(g.N), L = f[0][0], Rr = f[3][1];
    var p = snap(g, [[Rr, 82], [Rr - 6, 102], [Rr - 6, 112], [Rr - 16, 112], [L + 16, 112], [L + 6, 112], [L + 6, 102]]);
    o = o.concat([p[0]], round(p[1], p[2], p[3]), round(p[4], p[5], p[6]));
    o = o.concat(closed ? snap(g, [[L - 8, 84], [L - 10, 72], [L - 4, 64], [L, 64]])
                        : round(snap(g, [[14, 72]])[0], snap(g, [[8, 60]])[0], snap(g, [[18, 56]])[0]).concat(snap(g, [[26, 58], [L, 70]])));
    var cuts = [1, 2, 3].map(function (i) { return rect(g.r(f[i][0]) - w, g.r(f[i][2] + 6), g.r(f[i][0]), g.r(cut)); });
    if (closed) cuts.push(rect(g.r(L), g.r(cut + 4), g.r(L + 28), g.r(cut + 4) + w));
    else cuts.push(rect(g.r(L), g.r(52), g.r(L) + w, g.r(74)));
    return {
      hot: [g.N / 2, g.N / 2], parts: [{ p: [o] }], cuts: cuts,
      bands: [['cyan', 30, 42], ['red', 38, 50], ['cyan', 66, 76], ['red', 70, 84], ['cyan', 94, 106], ['red', 92, 104]],
      tear: { y: 90, dx: 3 }, play: [[80, 118]], frags: [[18, 94, 6, 3, 'cyan'], [100, 92, 7, 3, 'red']]
    };
  }
  function resize(g, vertical) {
    var L = g.h(54), d = g.r(30), w = g.h(30), s = g.h(10);
    var p = [[-L, 0], [-L + d, -w], [-L + d, -s], [L - d, -s], [L - d, -w], [L, 0], [L - d, w], [L - d, s], [-L + d, s], [-L + d, w]];
    if (vertical) p = p.map(function (q) { return [-q[1], q[0]]; });
    return {
      hot: [g.N / 2, g.N / 2], parts: [{ p: [centred(g, p)] }],
      bands: vertical ? [['cyan', 24, 36], ['red', 18, 30], ['cyan', 52, 62], ['red', 66, 78], ['cyan', 88, 98], ['red', 94, 106]]
                      : [['cyan', 44, 52], ['red', 36, 46], ['red', 50, 56], ['cyan', 78, 90], ['red', 76, 92]],
      tear: { y: vertical ? 92 : 78, dx: 3 }, play: vertical ? [[8, 48], [80, 120]] : [[30, 54], [76, 100]],
      frags: vertical ? [[26, 94, 6, 3, 'cyan'], [98, 90, 6, 3, 'red']] : [[14, 82, 6, 3, 'cyan'], [108, 80, 7, 3, 'red']]
    };
  }
  function diagonal(g, dir) {
    var t = g.h(42), k = g.r(38), w = Math.max(2.3, 7.6 * g.s) * Math.SQRT2;
    var a = -t, m = a + k / 2;     // hypotenuse midpoint
    var p = [[a, a], [a + k, a], [m + w / 2, m - w / 2], [-m + w / 2, -m - w / 2], [-a, -a - k], [-a, -a], [-a - k, -a], [-m - w / 2, -m + w / 2], [m - w / 2, m + w / 2], [a, a + k]];
    if (dir < 0) p = p.map(function (q) { return [-q[0], q[1]]; }).reverse();
    return {
      hot: [g.N / 2, g.N / 2], parts: [{ p: [centred(g, p)] }],
      bands: [['cyan', 26, 38], ['red', 22, 32], ['red', 42, 52], ['cyan', 72, 82], ['red', 90, 102], ['cyan', 94, 104]],
      tear: { y: 88, dx: 3 }, play: [[16, 48], [80, 112]],
      frags: dir > 0 ? [[50, 92, 6, 3, 'cyan'], [110, 86, 7, 3, 'red']] : [[10, 90, 6, 3, 'cyan'], [70, 88, 7, 3, 'red']]
    };
  }

  // Segmented loader. a = { rot (turns), head (slot), off: {slot: [angle, radius]}, gone: {slot: 1} }
  function ring(g, cx, cy, R, r, n, a, small) {
    a = a || {};
    var out = [], rot = a.rot || 0, off = a.off || {}, gone = a.gone || {};
    var ro = R * g.s, ri = r * g.s;
    // Leave room for the black keyline between neighbouring segments.
    var gap = 2 * border(g.N) + (small ? 0.6 : 0.2);
    for (var i = 0; i < n; i++) {
      if (gone[i]) continue;
      var o = off[i] || [0, 0], th = 2 * Math.PI * (i / n + rot) + o[0] - Math.PI / 2, push = o[1] * g.s;
      var ux = Math.cos(th), uy = Math.sin(th), vx = -uy, vy = ux;
      var wo = Math.max(0.8, Math.tan(Math.PI / n) * ro - gap / 2) * (small ? 0.8 : 0.72);
      var wi = Math.max(small ? 0.6 : 0.9, Math.tan(Math.PI / n) * ri - gap / 2) * 0.96;
      var a0 = ri + push, a1 = ro * 0.985 + push;
      var pt = function (d, w) { return [cx + ux * d + vx * w, cy + uy * d + vy * w]; };
      out.push({ plain: small, solid: small || i === (a.head | 0) % n, dim: small && i !== (a.head | 0) % n && i !== ((a.head | 0) + n - 1) % n,
                 p: [[pt(a0, -wi), pt(a1, -wo), pt(a1, wo), pt(a0, wi)]] });
    }
    return out;
  }

  // Same loader below 64 px: eight square pixels on a 3 x 3 grid stay crisp where a ring would blur.
  function pixels(g, x, y, a) {
    var slot = [[1, 0], [2, 0], [2, 1], [2, 2], [1, 2], [0, 2], [0, 1], [0, 0]], q = g.N < 48 ? 2 : 3, out = [];
    a = a || {};
    slot.forEach(function (c, i) {
      var o = (a.off || {})[i], dx = o ? Math.round(o[1] * g.s) : 0, X = x + c[0] * (q + 1) + dx, Y = y + c[1] * (q + 1);
      out.push({ plain: true, solid: true, dim: i !== (a.head | 0) && i !== ((a.head | 0) + 7) % 8, p: [rect(X, Y, X + q, Y + q)] });
    });
    return out;
  }

  function stroke(N) { return Math.max(1, Math.floor(N / 32 + 0.25)); }
  function border(N) { return Math.max(1, Math.round(N / 72)); }

  var cache = {};
  function build(name, N, anim) {
    var key = name + '|' + N;
    if (!anim && cache[key]) return cache[key];
    var m = SHAPES[name](Grid(N), anim);
    m.name = name; m.N = N; m.s = N / 128; m.w = stroke(N); m.b = border(N); m.cuts = m.cuts || [];
    if (!anim) cache[key] = m;
    return m;
  }

  /* ------------------------------------------------------------- drawing */

  var makeCanvas = function (w, h) {
    var c = document.createElement('canvas'); c.width = w; c.height = h; return c;
  };
  function useCanvas(fn) { makeCanvas = fn; pool = {}; }
  var pool = {};
  function scratch(id, w, h) {
    var c = pool[id];
    if (!c || c.width < w || c.height < h) c = pool[id] = makeCanvas(Math.max(w, c ? c.width : 0), Math.max(h, c ? c.height : 0));
    var x = c.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
    x.clearRect(0, 0, c.width, c.height);
    return x;
  }

  function trace(x, polys) {
    x.beginPath();
    polys.forEach(function (p) {
      p.forEach(function (q, i) {
        if (i) x.lineTo(q[0], q[1]); else x.moveTo(q[0], q[1]);
      });
      x.closePath();
    });
  }

  // Optical weight: a 1 px diagonal covers its pixels only partially and turns grey,
  // so diagonal edges get a heavier stroke at small sizes.
  function outline(x, polys, width, N, fine) {
    trace(x, polys); x.lineWidth = width; x.stroke();
    var mul = N <= 48 ? 1.36 : N <= 64 ? 1.15 : 1;
    if (fine) mul = 1 + (mul - 1) * 0.35;
    if (mul === 1) return;
    x.lineWidth = width * mul; x.beginPath();
    polys.forEach(function (p) {
      p.forEach(function (a, i) {
        var c = p[(i + 1) % p.length], dx = Math.abs(c[0] - a[0]), dy = Math.abs(c[1] - a[1]);
        if (Math.min(dx, dy) > 0.38 * Math.hypot(dx, dy)) { x.moveTo(a[0], a[1]); x.lineTo(c[0], c[1]); }
      });
    });
    x.stroke();
  }

  // Resting look; fx objects override parts of it.
  function resting(o) {
    return { split: 1, rgb: o.rgb, intensity: o.intensity, compress: 0, invert: false, flash: 0, slices: [], frags: [], extra: [], scan: 0, detail: true };
  }

  /*
   * Draws the cursor with its N x N cell at (ox, oy) of ctx.
   * margin: extra px around the cell effects may use (0 for cursor files).
   */
  function render(ctx, m, fx, ox, oy, margin) {
    var M = margin || 0, W = m.N + 2 * M, s = m.s, w = m.w, b = m.b, k = fx.intensity;
    var all = [], ink = [], rgb = [];
    m.parts.forEach(function (q) {
      all = all.concat(q.p);
      if (!q.solid) ink = ink.concat(q.p);
      if (!q.plain) rgb = rgb.concat(q.p);              // tiny loader segments carry no fringes
    });

    // Compression squeezes geometry (not pixels) below a fixed line, so strokes stay sharp.
    // Edges are split at that line first: nothing above it, the tip included, may move.
    var cuts = m.cuts;
    if (fx.compress && !m.tipDown) {
      var yc = m.play[m.play.length - 1][0] * s, sq = 1 - 0.13 * fx.compress, fold = function (polys) {
        return polys.map(function (p) {
          var out = [];
          p.forEach(function (a, i) {
            var c = p[(i + 1) % p.length];
            out.push([a[0], a[1] > yc ? yc + (a[1] - yc) * sq : a[1]]);
            if ((a[1] - yc) * (c[1] - yc) < 0) out.push([a[0] + (c[0] - a[0]) * (yc - a[1]) / (c[1] - a[1]), yc]);
          });
          return out;
        });
      };
      all = fold(all); ink = fold(ink); rgb = fold(rgb); cuts = fold(cuts);
    }

    var d = fx.rgb > 0 ? Math.max(1, Math.round(2.7 * s * fx.rgb * fx.split)) : 0;
    var slabs = [];
    function slab(c, y0, y1, mul) {
      var a = Math.round(y0 * s), z = Math.max(a + 1, Math.round(y1 * s));
      var dd = Math.max(1, Math.round(d * (mul || 1) * (c === 'red' && m.N >= 48 ? m.redBoost || 1 : 1)));
      if (d) slabs.push({ c: COLOR[c], dx: c === 'cyan' ? -dd : dd, y0: a, y1: z });
    }
    m.bands.forEach(function (q, i) {
      if (k < 0.8 && i % 2 && !m.redBoost) return;            // Subtle keeps half of the resting slabs
      slab(q[0], q[1], q[2], 1);
    });
    fx.extra.forEach(function (q) { slab(q[0], q[1], q[2], q[3]); });

    var A = scratch('a', W, W);
    A.save(); A.translate(M, M); A.lineJoin = 'miter'; A.miterLimit = 4;

    function band(q, pad, fn) {
      A.save(); A.beginPath(); A.rect(-M, q.y0 - pad, W, q.y1 - q.y0 + 2 * pad); A.clip();
      A.translate(q.dx, 0); fn(); A.restore();
    }
    function shape(v) { trace(A, v || all); A.fill('evenodd'); }
    function key(v, q) { outline(A, q || all, v || 2 * b, m.N, m.fine); }

    A.fillStyle = A.strokeStyle = COLOR.black;
    key(); shape();
    slabs.forEach(function (q) { band(q, b, function () { key(0, rgb); shape(rgb); }); });
    slabs.forEach(function (q) { A.fillStyle = q.c; band(q, 0, function () { shape(rgb); }); });

    var paper = fx.invert ? COLOR.ink : COLOR.white, core = fx.invert ? COLOR.white : COLOR.ink;
    if (fx.flash) {      // recolours the keyline in place; the silhouette stays the same
      A.globalCompositeOperation = 'source-atop'; A.strokeStyle = COLOR.white; key(2 * b * fx.flash); A.globalCompositeOperation = 'source-over';
    }
    A.fillStyle = paper; shape();

    var I = scratch('i', W, W);
    I.save(); I.translate(M, M); I.lineJoin = 'miter'; I.miterLimit = 4;
    I.fillStyle = core; trace(I, ink); I.fill('evenodd');
    I.globalCompositeOperation = 'destination-out'; outline(I, ink, 2 * w, m.N, m.fine); I.globalCompositeOperation = 'source-over';
    if (cuts.length) { I.globalCompositeOperation = 'destination-out'; trace(I, cuts); I.fill(); }
    I.restore();
    A.drawImage(I.canvas, 0, 0, W, W, -M, -M, W, W);
    m.parts.forEach(function (q) { if (q.dim) { A.fillStyle = COLOR.dim; trace(A, q.p); A.fill(); } });
    A.restore();

    /* horizontal displacement: whole pixels only, accumulated per row */
    var shift = new Int16Array(W), hair = [];
    function push(y0, y1, dx) {
      var px = dx * s * k, a = Math.round(y0 * s), z = Math.round(y1 * s);
      px = px === 0 ? 0 : (px < 0 ? -1 : 1) * Math.max(1, Math.round(Math.abs(px)));
      for (var y = Math.max(0, a + M); y < Math.min(W, z + M); y++) shift[y] += px;
      return a + M;
    }
    if (m.tear && fx.detail) {
      var y = m.tear.up ? push(0, m.tear.y, m.tear.dx) : push(m.tear.y, 128, m.tear.dx);
      hair.push(m.tear.up ? Math.round(m.tear.y * s) + M : y);
    }
    fx.slices.forEach(function (q) { var y = push(q[0], q[1], q[2]); if (q[3]) hair.push(y); });
    if (fx.scan) {
      var step = Math.max(1, Math.round(3 * s));
      m.play.forEach(function (p) {
        for (var y = Math.round(p[0] * s); y < p[1] * s; y++) if (Math.floor(y / step) % 2) shift[y + M] += Math.round(Math.max(1, fx.scan * s));
      });
    }

    var X = ctx;
    for (var y0 = 0; y0 < W;) {
      var y1 = y0 + 1;
      while (y1 < W && shift[y1] === shift[y0]) y1++;
      var sx = shift[y0], from = Math.max(0, -sx), len = W - Math.abs(sx);
      if (len > 0) X.drawImage(A.canvas, from, y0, len, y1 - y0, ox - M + from + sx, oy - M + y0, len, y1 - y0);
      y0 = y1;
    }

    // Hairline: the bright scan row along a tear, slightly wider than the cursor.
    if (m.N >= 48 && !m.quiet) hair.forEach(function (y) {
      if (y < 0 || y >= W) return;
      var h = scratch('h', W, 1), over = Math.max(1, Math.round(3 * s));
      h.drawImage(A.canvas, 0, y, W, 1, shift[y] - over, 0, W, 1);
      h.drawImage(A.canvas, 0, y, W, 1, shift[y] + over, 0, W, 1);
      h.globalCompositeOperation = 'source-in'; h.fillStyle = COLOR.white; h.fillRect(0, 0, W, 1);
      X.drawImage(h.canvas, 0, 0, W, 1, ox - M, oy - M + y, W, 1);
    });

    /* pixel fragments */
    function frag(q) {
      var fw = Math.max(1, Math.round(q[2] * s)), fh = Math.max(1, Math.round(q[3] * s));
      X.fillStyle = COLOR[q[4]] || COLOR.white;
      X.fillRect(ox + Math.round(q[0] * s), oy + Math.round(q[1] * s), fw, fh);
    }
    if (fx.detail && m.N >= 48 && k >= 0.8) m.frags.forEach(frag);
    fx.frags.forEach(frag);
  }

  /* ----------------------------------------------------------- animation */
  // One step is 1/30 s: digital corruption should jump, not ease.
  var STEP = 1000 / 30;

  function pick(m, r, h) {        // random strip inside a displaceable range
    var p = m.play[Math.floor(r() * m.play.length)];
    var y = p[0] + r() * Math.max(1, p[1] - p[0] - h);
    return [y, Math.min(p[1], y + h)];
  }
  function edge(m, side) {        // rough silhouette edge in units, for spawning fragments
    var lo = 1e9, hi = -1e9;
    m.parts.forEach(function (q) { q.p.forEach(function (p) { p.forEach(function (v) { lo = Math.min(lo, v[0]); hi = Math.max(hi, v[0]); }); }); });
    return (side < 0 ? lo : hi) / m.s;
  }
  function cleanFrag(m, q) {      // fragments never cover the hotspot
    var hx = m.hot[0] / m.s, hy = m.hot[1] / m.s;
    return Math.abs(q[0] + q[2] / 2 - hx) > 14 || Math.abs(q[1] + q[3] / 2 - hy) > 10;
  }

  var FX = {
    STEP: STEP,
    rest: resting,

    // 4 steps, 133 ms
    idle: function (m, o, step, seed) {
      var r = rng(seed * 977 + 13), fx = resting(o), q = m.quiet ? 0.5 : 1;
      var a = pick(m, r, 9 + r() * 9), b = pick(m, r, 5 + r() * 5), dir = r() < 0.5 ? -1 : 1, detach = r() < 0.6, side = r() < 0.5 ? -1 : 1;
      if (step === 0) { fx.slices = [[a[0], a[1], 5 * dir * q, true]]; fx.extra = [['cyan', a[0] - 4, a[1] + 4, 1.5], ['red', a[0] - 4, a[1] + 4, 1.5]]; }
      if (step === 1) { fx.slices = [[a[0], a[1], -7 * dir * q, true], [b[0], b[1], 5 * dir * q]]; fx.split = 1.6; fx.extra = [['cyan', a[0] - 6, a[1] + 8, 1.4], ['red', a[0] - 6, a[1] + 8, 1.4]]; }
      if (step === 2) { fx.slices = [[b[0], b[1], -3 * dir * q]]; fx.split = 1.3; }
      if (detach && step > 0 && !m.quiet) {
        var f = [edge(m, side) + side * (2 + 6 * step) - (side < 0 ? 5 : 0), a[0] + 2, step === 3 ? 3 : 6, 3, side < 0 ? 'cyan' : 'red'];
        if (cleanFrag(m, f)) fx.frags.push(f);
      }
      return fx;
    },

    // 2 steps, then FX.held until release
    down: function (m, o, step, seed) {
      if (step >= 2) return FX.held(m, o);
      var r = rng(seed * 31 + 7), fx = resting(o), p = m.play[m.play.length - 1], L = p[1] - p[0], n = step + 1, dir = r() < 0.5 ? -1 : 1;
      fx.compress = step ? 1 : 0.6; fx.split = 1.5 + 0.7 * step;
      fx.slices = [[p[0] + L * 0.18, p[0] + L * 0.36, 4 * n * dir, true], [p[0] + L * 0.42, p[0] + L * 0.58, -5 * n * dir, true], [p[0] + L * 0.7, p[0] + L * 0.84, 3 * n * dir]];
      fx.extra = [['cyan', p[0], p[1], 1], ['red', p[0], p[1], 1]];
      fx.frags = burst(m, r, 5, step);
      return fx;
    },
    held: function (m, o) {
      var fx = resting(o), p = m.play[m.play.length - 1], L = p[1] - p[0];
      fx.compress = 1; fx.split = 1.3;
      fx.slices = [[p[0] + L * 0.4, p[0] + L * 0.56, -3]];
      return fx;
    },
    // 3 steps, 100 ms
    up: function (m, o, step, seed) {
      var r = rng(seed * 31 + 7), fx = resting(o), p = m.play[m.play.length - 1], L = p[1] - p[0];
      if (step === 0) { fx.compress = 0.4; fx.slices = [[p[0] + L * 0.18, p[0] + L * 0.36, -2], [p[0] + L * 0.42, p[0] + L * 0.58, 3]]; fx.frags = burst(m, r, 4, 2); }
      if (step === 1) { fx.rgb = 0; fx.flash = 1; fx.detail = false; fx.frags = burst(m, r, 2, 3); }
      if (step === 2) { fx.rgb = 0; fx.flash = 0.5; }
      return fx;
    },
    // 6 steps, 200 ms
    right: function (m, o, step, seed) {
      var r = rng(seed * 53 + 3), fx = resting(o), a = pick(m, r, 16), b = pick(m, r, 10), dir = r() < 0.5 ? -1 : 1;
      if (step < 3) { fx.invert = true; fx.split = 1.8 + step * 0.4; fx.scan = [4, 7, 4][step]; m.play.forEach(function (p) { fx.extra.push(['cyan', p[0], p[1], 1.2], ['red', p[0], p[1], 1.2]); }); }
      if (step === 1) fx.slices = [[a[0], a[1], 8 * dir, true], [b[0], b[1], -9 * dir, true]];
      if (step === 2) fx.slices = [[a[0], a[1], -6 * dir, true]];
      if (step === 3) { fx.scan = 2.5; fx.split = 1.6; fx.slices = [[b[0], b[1], 5 * dir]]; }
      if (step === 4) { fx.split = 1.3; fx.slices = [[b[0], b[1], -3 * dir]]; }
      fx.frags = step < 5 ? burst(m, r, 6, step) : [];
      return fx;
    },
    // v = 0..1 velocity, vx = horizontal direction -1..1
    move: function (m, o, v, vx) {
      var fx = resting(o);
      if (m.quiet) return fx;
      fx.split = 1 + 1.5 * v;
      if (v > 0.35) { var p = m.play[m.play.length - 1], L = p[1] - p[0]; fx.slices = [[p[0] + L * 0.3, p[0] + L * 0.55, -5 * v * (vx < 0 ? -1 : 1)]]; }
      return fx;
    },
    drag: function (m, o, v, vx, seed) {
      var fx = FX.held(m, o), r = rng(seed * 71 + 5), a = pick(m, r, 9), dir = vx < 0 ? 1 : -1;
      fx.compress = 0.5; fx.split = 1.2 + v;
      fx.slices = [[a[0], a[1], dir * (2 + 6 * v)]];
      if (v > 0.15) { var side = dir, f = [edge(m, side) + side * (4 + 8 * r()) - (side < 0 ? 5 : 0), a[0], 5, 3, side < 0 ? 'cyan' : 'red']; if (cleanFrag(m, f)) fx.frags = [f]; }
      return fx;
    },
    // Interrupted signal for the prohibition symbol, 5 steps
    denied: function (m, o, step, seed) {
      var r = rng(seed * 19 + 1), fx = resting(o), a = pick(m, r, 14), b = pick(m, r, 9);
      fx.split = [2.2, 2.8, 1, 2.2, 1.4][step] || 1;
      if (step === 0) fx.slices = [[a[0], a[1], 7, true]];
      if (step === 1) fx.slices = [[a[0], a[1], -8, true], [b[0], b[1], 9]];
      if (step === 3) fx.slices = [[b[0], b[1], 6, true]];
      if (step !== 2) fx.frags = [[116, a[0], 7, 3, 'red'], [110, b[0], 5, 3, 'red']].filter(function (q) { return cleanFrag(m, q); });
      return fx;
    },
    // Loader geometry + fx for frame i of LOADER frames
    LOADER: 24,
    // calm = true leaves out the desync/tear, for clean laps between glitches
    loader: function (shape, N, o, i, calm) {
      var n = shape === 'work' ? 8 : N < 48 ? 8 : 12, F = FX.LOADER, k = o.intensity, off = {}, gone = {};
      // 90 degrees per loop is a whole number of slots for both 8 and 12, so the loop is seamless.
      var a = { rot: 0.25 * i / F, head: 0, off: off, gone: gone };
      // Head travels against the slot numbering of the rotated ring so it also closes the loop.
      a.head = Math.floor(i * (shape === 'work' && N < 64 ? n : n * 0.75) / F) % n;   // the pixel version does not rotate
      var lag = [0, 0, 0, 0, 0, 0, 0, 0, 1, 2, 3, 3, 2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0][i];
      if (calm) lag = 0;
      if (lag) { off[2] = [-0.09 * lag * k, 2.2 * lag * k]; off[Math.floor(n * 0.6)] = [0.07 * lag * k, -1.5 * lag * k]; }
      if (!calm && i === 11 && n === 12) gone[7] = 1;
      var m = build(shape, N, a), fx = resting(o);
      if (calm) return { model: m, fx: fx };
      if (i === 10) { fx.slices = shape === 'work' ? [[84, 94, 5]] : [[88, 100, 7, true]]; fx.split = 1.7; }
      if (i === 11) { fx.slices = shape === 'work' ? [[84, 94, -4]] : [[84, 96, -6, true], [22, 32, 5]]; fx.split = 2; }
      if (i === 12) { fx.slices = shape === 'work' ? [] : [[22, 32, -4]]; fx.split = 1.4; }
      if (lag && shape === 'busy') fx.frags = [[118 + lag, 40, 5, 3, 'red'], [4 - lag, 84, 6, 3, 'cyan']];
      return { model: m, fx: fx };
    }
  };

  /*
   * Plan for the localised display tear: horizontal strips relative to the hotspot, in px.
   * Mirrored in engine/GlitchLive.cs; keep both in step. 5 steps, 167 ms.
   */
  var DECAY = [0.7, 1, 0.55, 0.3, 0.12];
  function strips(radius, N, k, step, seed) {
    if (step >= DECAY.length) return [];
    var r = rng(seed * 101 + 17), out = [], n = 4, y = Math.round(N * 0.42), dir = r() < 0.5 ? -1 : 1;
    for (var i = 0; i < n; i++) {
      var h = Math.max(3, Math.round(radius * (0.08 + r() * 0.13))), a = r(), b = r(), c = r();
      var shift = dir * (i % 2 ? -1 : 1) * radius * (0.08 + c * 0.16) * DECAY[step] * k;
      out.push({ y: y, h: h, x0: -Math.round(radius * (0.45 + a * 0.55)), x1: Math.round(radius * (0.6 + b * 0.6)), dx: Math.round(shift), split: Math.max(1, Math.round(radius * 0.045 * DECAY[step] * k)), line: i < 3 && step < 3 });
      y += h;
    }
    return out;
  }
  FX.strips = strips;
  FX.STRIP_STEPS = DECAY.length;

  function burst(m, r, n, step) {
    var out = [], p = m.play[m.play.length - 1], lo = edge(m, -1), hi = edge(m, 1);
    for (var i = 0; i < n; i++) {
      var side = i % 2 ? 1 : -1, y = p[0] + r() * (p[1] - p[0]), sp = 4 + r() * 5, len = 4 + Math.floor(r() * 3) * 2, c = i === 4 ? 'white' : side < 0 ? 'cyan' : 'red';
      var x = side < 0 ? lo + 2 - sp * (step + 1) - len : hi - 14 + sp * (step + 1);
      var q = [x, y + (r() - 0.5) * 4 * step, Math.max(3, len - step), 3, c];
      if (cleanFrag(m, q)) out.push(q);
    }
    return out;
  }

  /* Interleaves two rendered cells for the shape-change transition (3 steps, 100 ms). */
  function morph(ctx, a, b, o, step, seed, ox, oy, margin) {
    var M = margin || 0, r = rng(seed * 11 + 5), W = Math.max(a.N, b.N) + 2 * M, i = 0;
    function draw(m, share) {
      var c = scratch('m', W, W), fx = resting(o), p = m.play[0];
      fx.split = 1.8; render(c, m, fx, M, M, M);
      for (var y = 0; y < W;) {
        var h = Math.max(2, Math.round((3 + r() * 8) * m.s));
        // Rows of the outgoing and incoming shape alternate; the share shifts over time.
        if (r() < share) ctx.drawImage(c.canvas, 0, y, W, Math.min(h, W - y), ox - M + Math.round((r() - 0.5) * 8 * m.s * o.intensity * (Math.abs(y - M - m.hot[1]) < 6 * m.s ? 0 : 1)), oy - M + y, W, Math.min(h, W - y));
        y += h;
      }
    }
    draw(b, [0.45, 0.75, 1][step]);
    if (step < 2) { ctx.save(); ctx.translate(b.hot[0] - a.hot[0], b.hot[1] - a.hot[1]); draw(a, [0.5, 0.2][step]); ctx.restore(); }
  }

  /* Editable vector source. Layered SVG of the resting pose at a given size. */
  function toSVG(name, N) {
    var m = build(name, N), F = FX.loader, w = m.w, b = m.b;
    if (name === 'busy' || name === 'work') m = F(name, N, settings(), 0).model;
    function d(polys) { return polys.map(function (p) { return 'M' + p.map(function (q) { return +q[0].toFixed(2) + ' ' + +q[1].toFixed(2); }).join('L') + 'Z'; }).join(''); }
    var all = [], ink = [];
    m.parts.forEach(function (q) { all = all.concat(q.p); if (!q.solid) ink = ink.concat(q.p); });
    var dx = Math.max(1, Math.round(2.7 * m.s)), out = [], defs = [];
    function bands(cls, attrs) {
      return m.bands.map(function (q, i) {
        var x = q[0] === 'cyan' ? -dx : Math.round(dx * (m.redBoost || 1));
        return '<g clip-path="url(#b' + i + (attrs.pad ? 'k' : '') + ')"><use href="#s" x="' + x + '" ' + (attrs.pad ? 'class="key"' : 'fill="' + COLOR[q[0]] + '"') + '/></g>';
      }).join('\n    ');
    }
    m.bands.forEach(function (q, i) {
      var y = Math.round(q[1] * m.s), h = Math.max(1, Math.round(q[2] * m.s) - y);
      defs.push('<clipPath id="b' + i + '"><rect x="-8" y="' + y + '" width="' + (N + 16) + '" height="' + h + '"/></clipPath>');
      defs.push('<clipPath id="b' + i + 'k"><rect x="-8" y="' + (y - b) + '" width="' + (N + 16) + '" height="' + (h + 2 * b) + '"/></clipPath>');
    });
    out.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + N + ' ' + N + '" width="' + N * 4 + '" height="' + N * 4 + '" data-hotspot="' + m.hot.join(',') + '">');
    out.push('  <title>GLITCH.exe - ' + name + '</title>');
    out.push('  <style>.key{fill:#000;stroke:#000;stroke-width:' + 2 * b + ';stroke-miterlimit:4}</style>');
    out.push('  <defs>\n    <path id="s" fill-rule="evenodd" d="' + d(all) + '"/>\n    <clipPath id="core"><path clip-rule="evenodd" d="' + (d(ink) || 'M0 0') + '"/></clipPath>\n    ' + defs.join('\n    ') + '\n  </defs>');
    out.push('  <g id="keyline"><use href="#s" class="key"/>\n    ' + bands('', { pad: 1 }) + '\n  </g>');
    out.push('  <g id="channels">\n    ' + bands('', {}) + '\n  </g>');
    out.push('  <use id="outline" href="#s" fill="' + COLOR.white + '"/>');
    out.push('  <g id="interior" clip-path="url(#core)"><path fill-rule="evenodd" d="' + d(ink) + '" fill="' + COLOR.ink + '" stroke="' + COLOR.white + '" stroke-width="' + 2 * w + '" stroke-miterlimit="4"/></g>');
    var dim = m.parts.filter(function (q) { return q.dim; });
    if (dim.length) out.push('  <path id="dim" d="' + dim.map(function (q) { return d(q.p); }).join('') + '" fill="' + COLOR.dim + '"/>');
    if (m.cuts.length) out.push('  <path id="detail" d="' + d(m.cuts) + '" fill="' + COLOR.white + '"/>');
    if (m.frags.length) out.push('  <g id="fragments">' + m.frags.map(function (q) { return '<rect x="' + Math.round(q[0] * m.s) + '" y="' + Math.round(q[1] * m.s) + '" width="' + Math.round(q[2] * m.s) + '" height="' + Math.round(q[3] * m.s) + '" fill="' + COLOR[q[4]] + '"/>'; }).join('') + '</g>');
    out.push('</svg>');
    return out.join('\n') + '\n';
  }

  return { COLOR: COLOR, DEFAULTS: DEFAULTS, PRESETS: PRESETS, SHAPES: Object.keys(SHAPES), settings: settings, rng: rng, build: build, render: render, morph: morph, FX: FX, toSVG: toSVG, useCanvas: useCanvas };
});
