/* Backgrounds for the bench. Each scene paints a canvas, so the display tear can displace real pixels. */
(function (root) {
  'use strict';
  function noise(seed) {
    var p = new Float32Array(65536), r = Glitch.rng(seed);
    for (var i = 0; i < 65536; i++) p[i] = r();
    function at(x, y) { return p[((x & 255) + (y & 255) * 256)]; }
    function n(x, y) {
      var a = Math.floor(x), b = Math.floor(y), u = x - a, v = y - b; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      return (at(a, b) * (1 - u) + at(a + 1, b) * u) * (1 - v) + (at(a, b + 1) * (1 - u) + at(a + 1, b + 1) * u) * v;
    }
    return {
      fbm: function (x, y, o) { var s = 0, k = 0.5; for (var i = 0; i < o; i++) { s += n(x, y) * k; x = x * 2.03 + 17; y = y * 2.03 + 9; k *= 0.5; } return s; },
      ridge: function (x, y, o) { var s = 0, k = 0.5; for (var i = 0; i < o; i++) { s += (1 - Math.abs(2 * n(x, y) - 1)) * k; x = x * 2.1 + 31; y = y * 2.1 + 5; k *= 0.5; } return s; }
    };
  }
  // Generated black and white alpine picture: lit ridges, snow, mist, film grain.
  function mountains(W, H) {
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d'), im = x.createImageData(W, H), d = im.data, N = noise(41), g = Glitch.rng(5), s = 1000 / W;
    var lum = new Float32Array(W * H);
    for (var j = 0; j < H; j++) for (var i = 0; i < W; i++) lum[j * W + i] = 0.6 + 0.26 * N.fbm(i * s / 260, j * s / 150, 5) - 0.1 * j / H;
    [[0.36, 0.30, 330, 0.60, 3, 0.10], [0.50, 0.44, 250, 0.32, 11, 0.42], [0.86, 0.34, 210, 0.08, 23, -0.25]].forEach(function (L, li) {
      for (var i = 0; i < W; i++) {
        var u = i * s, top = (L[0] - L[5] * (u / 1000 - 0.5) * 1.1 - L[1] * (N.ridge(u / L[2] + L[4], L[4], 7) - 0.62) * 1.5) * H;
        for (var j = Math.max(0, Math.floor(top)); j < H; j++) {
          var v = j * s, dep = (j - top) * s;
          // height field slope along the light direction gives the rock relief
          var q = 62, a = N.ridge((u + dep * 0.35) / q + L[4], v / (q * 1.5) + L[4], 6), b = N.ridge((u + 3 + dep * 0.35) / q + L[4], (v + 3) / (q * 1.5) + L[4], 6);
          var lit = Math.max(0, Math.min(1, 0.30 + (a - b) * 5.2)), rock = 0.05 + 0.30 * lit;
          var snow = Math.max(0, Math.min(1, (N.fbm(u / 40 + 7, v / 26, 5) + (a - b) * 2.6 - 0.60 - dep / 1500) * 7)) * (li === 2 ? 0.55 : 0.9);
          var val = rock * (1 - snow) + (0.62 + 0.3 * lit) * snow;
          var mist = Math.max(0, Math.min(1, L[3] * 0.8 + (dep / (li === 2 ? 900 : 330)) * (0.2 + 1.5 * N.fbm(u / 190 + 3 * li, v / 80 + li, 5)) - 0.12));
          lum[j * W + i] = val * (1 - mist) + (0.70 - 0.16 * v / 1000) * mist;
        }
      }
    });
    for (var k = 0; k < W * H; k++) { var t = Math.max(0, Math.min(1, lum[k])); t = t * t * (3 - 2 * t) * 0.55 + t * 0.45 + (g() - 0.5) * 0.07; d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = t * 255; d[k * 4 + 3] = 255; }
    x.putImageData(im, 0, 0);
    return c;
  }
  function cover(x, img, W, H) {
    var k = Math.max(W / img.width, H / img.height); x.imageSmoothingQuality = 'high';
    x.drawImage(img, (W - img.width * k) / 2, (H - img.height * k) / 2, img.width * k, img.height * k);
  }

  var photo = null;
  var app = { win: { x: 0.05, y: 0.07 }, split: 190, w: 0, h: 0, map: { x: 0, y: 0 }, sel: null, count: 0 };
  var TEXT = 'The signal drops for a moment and the pointer tears. Two rows of pixels slide apart, cyan to the left and red to the right, then everything locks back into place. Select this paragraph to check that the text cursor stays clean while you read. The full log is linked below.';

  // Paints the application scene and returns its hit regions, last one on top. Coordinates are CSS px.
  function paintApp(x, W, H) {
    var R = [], f = '14px "Segoe UI",system-ui,sans-serif', w = Math.min(W - 24, Math.max(320, app.w || Math.min(860, W * 0.88))), h = Math.min(H - 70, Math.max(300, app.h || H * 0.78));
    var X = Math.round(Math.max(8, Math.min(W - 80, app.win.x * W))), Y = Math.round(Math.max(8, Math.min(H - 60, app.win.y * H)));
    function box(a, b, c, d, fill, line) { x.fillStyle = fill; x.fillRect(a, b, c, d); if (line) { x.strokeStyle = line; x.lineWidth = 1; x.strokeRect(a + 0.5, b + 0.5, c - 1, d - 1); } }
    function say(s, a, b, col, font) { x.fillStyle = col || '#1d1f24'; x.font = font || f; x.fillText(s, a, b); }
    function hit(a, b, c, d, cur, id) { R.push({ x: a, y: b, w: c, h: d, cursor: cur, id: id }); }
    x.textBaseline = 'middle';
    box(0, 0, W, H, '#5d7480'); box(0, H * 0.62, W, H * 0.38, '#4b5f69');
    box(X + 6, Y + 8, w, h, 'rgba(0,0,0,.28)'); box(X, Y, w, h, '#ffffff', '#22252b');
    box(X, Y, w, 36, '#e6e8eb', '#22252b'); say('Signal log', X + 14, Y + 19, '#1d1f24', '600 ' + f); hit(X, Y, w, 36, 'move', 'title');
    say('?', X + w - 26, Y + 19, '#1d1f24', '700 ' + f); hit(X + w - 40, Y, 40, 36, 'help', 'help');
    var sp = Math.min(app.split, w * 0.4), top = Y + 36, bot = Y + h;
    box(X + 1, top, sp, h - 37, '#f3f4f6');
    ['Overview', 'Captures', 'Channels', 'Archive'].forEach(function (s, i) { if (i === 1) box(X + 1, top + 10 + i * 36, sp, 32, '#d5dbe1'); say(s, X + 16, top + 27 + i * 36); hit(X + 1, top + 10 + i * 36, sp, 32, 'hand', 'nav'); });
    box(X + sp, top, 1, h - 37, '#aab0b8'); hit(X + sp - 4, top, 9, h - 37, 'ew', 'split');
    var cx = X + sp + 24, cw = w - sp - 48, y = top + 30;
    say('Capture 0417', cx, y, '#1d1f24', '700 22px "Segoe UI",system-ui,sans-serif'); y += 30;
    var mono = '14px Consolas,Menlo,monospace'; x.font = mono; var ch = x.measureText('M').width, cols = Math.max(16, Math.floor(cw / ch)), lines = [''];
    TEXT.split(' ').forEach(function (q) { var L = lines.length - 1; if ((lines[L] + q).length > cols) lines.push(q + ' '); else lines[L] += q + ' '; });
    app.text = { x: cx, y: y, ch: ch, lh: 22, lines: lines };
    lines.forEach(function (s, i) {
      if (app.sel) {
        var a = app.sel[0], b = app.sel[1]; if (a[1] > b[1] || (a[1] === b[1] && a[0] > b[0])) { var t = a; a = b; b = t; }
        if (i >= a[1] && i <= b[1]) { var s0 = i === a[1] ? a[0] : 0, s1 = i === b[1] ? b[0] : s.length; box(cx + s0 * ch, y - 11, Math.max(1, (s1 - s0) * ch), 22, '#a9cdf5'); }
      }
      say(s, cx, y, '#1d1f24', mono); y += 22;
    });
    hit(cx - 8, app.text.y - 14, cw + 16, lines.length * 22 + 8, 'ibeam', 'text');
    y += 6; say('Open the full log', cx, y, '#0a58c2'); x.font = f; var lw = x.measureText('Open the full log').width; box(cx, y + 9, lw, 1, '#0a58c2'); hit(cx, y - 12, lw, 24, 'hand', 'link'); y += 34;
    var bx = cx; [['Capture' + (app.count ? ' (' + app.count + ')' : ''), '#080a10', '#f8f8f5', 'hand', 'go'], ['Export', '#dcdfe3', '#8b9098', 'no', 'off'], ['Uploading', '#ffffff', '#1d1f24', 'work', 'work']].forEach(function (b) {
      x.font = f; var bw = x.measureText(b[0]).width + 28; if (bx + bw > cx + cw) return; box(bx, y - 17, bw, 34, b[1], b[4] === 'work' ? '#22252b' : null); say(b[0], bx + 14, y, b[2]); hit(bx, y - 17, bw, 34, b[3], b[4]); bx += bw + 10;
    }); y += 32;
    var ph = bot - y - 18;
    if (ph > 60) {
      var pw = (cw - 24) / 3;
      [['Drag to pan', 'grab', 'map'], ['Draw', 'cross', 'draw'], ['Loading', 'busy', 'busy']].forEach(function (p, i) {
        var a = Math.round(cx + i * (pw + 12)), b = Math.round(pw); box(a, y, b, ph, ['#dfe6da', '#ffffff', '#eceef1'][i], '#22252b');
        if (!i) { x.save(); x.beginPath(); x.rect(a + 1, y + 1, b - 2, ph - 2); x.clip(); x.strokeStyle = '#9fb394'; x.lineWidth = 2; for (var k = -6; k < 14; k++) { x.beginPath(); for (var t = 0; t <= b; t += 6) x.lineTo(a + t, y + k * 22 + 12 * Math.sin((t - app.map.x) / 38 + k) + app.map.y % 440); x.stroke(); } x.restore(); }
        if (i === 1) { x.strokeStyle = '#d4d7db'; x.lineWidth = 1; for (var q = 12; q < b; q += 12) { x.beginPath(); x.moveTo(a + q + 0.5, y + 1); x.lineTo(a + q + 0.5, y + ph - 1); x.stroke(); } }
        say(p[0], a + 10, y + 16, '#1d1f24', '600 ' + f); hit(a, y, b, ph, p[1], p[2]);
      });
    }
    hit(X + 12, bot - 4, w - 24, 8, 'ns', 'south'); hit(X + w - 4, top, 8, h - 50, 'ew', 'east'); hit(X + w - 12, bot - 12, 16, 16, 'nwse', 'corner');
    app.box = [X, Y, w, h];
    return R;
  }

  function targets(x, W, H) {
    x.fillStyle = '#8a8b8f'; x.fillRect(0, 0, W, H);
    var R = [], c = Math.max(3, Math.floor(W / 150)), r = Math.max(2, Math.floor(H / 130));
    for (var j = 0; j < r; j++) for (var i = 0; i < c; i++) {
      var a = Math.round((i + 0.5) * W / c), b = Math.round((j + 0.5) * H / r), dark = (i + j) % 2;
      x.fillStyle = dark ? '#080a10' : '#f8f8f5'; x.fillRect(a - 30, b - 30, 61, 61);
      x.fillStyle = dark ? '#f8f8f5' : '#080a10'; x.fillRect(a - 12, b, 8, 1); x.fillRect(a + 5, b, 8, 1); x.fillRect(a, b - 12, 1, 8); x.fillRect(a, b + 5, 1, 8); x.fillRect(a, b, 1, 1);
      R.push({ x: a - 30, y: b - 30, w: 61, h: 61, cursor: 'arrow', id: 'target', cx: a, cy: b });
    }
    return R;
  }

  root.Scenes = {
    app: app,
    list: [
      ['photo', 'Mountains', function (x, W, H) { photo = photo || mountains(1000, 640); cover(x, photo, W, H); return []; }],
      ['white', 'White', function (x, W, H) { x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); return []; }],
      ['black', 'Black', function (x, W, H) { x.fillStyle = '#000'; x.fillRect(0, 0, W, H); return []; }],
      ['app', 'Application', paintApp],
      ['targets', 'Hotspot test', targets],
      ['own', 'Your image', function (x, W, H) { x.fillStyle = '#d9d9d6'; x.fillRect(0, 0, W, H); if (root.Scenes.image) cover(x, root.Scenes.image, W, H); return []; }]
    ]
  };
})(window);
