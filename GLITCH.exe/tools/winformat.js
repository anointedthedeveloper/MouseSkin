/* Writers and a reader for Windows .cur and .ani files. No dependencies. */
'use strict';

// 32 bpp BGRA DIB with a 1 bpp AND mask, the format every Windows version loads.
function dib(img) {
  const { width: w, height: h, data } = img, maskRow = Math.ceil(w / 32) * 4;
  const b = Buffer.alloc(40 + w * h * 4 + maskRow * h);
  b.writeUInt32LE(40, 0); b.writeInt32LE(w, 4); b.writeInt32LE(h * 2, 8);
  b.writeUInt16LE(1, 12); b.writeUInt16LE(32, 14); b.writeUInt32LE(w * h * 4 + maskRow * h, 20);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((h - 1 - y) * w + x) * 4, d = 40 + (y * w + x) * 4, a = data[s + 3];
    if (a) { b[d] = data[s + 2]; b[d + 1] = data[s + 1]; b[d + 2] = data[s]; b[d + 3] = a; }
    if (a < 128) b[40 + w * h * 4 + y * maskRow + (x >> 3)] |= 0x80 >> (x & 7);
  }
  return b;
}

// images: [{ width, height, data, hot: [x, y], png }]. Sizes above 64 px use PNG when given.
function cur(images) {
  const head = Buffer.alloc(6 + 16 * images.length), body = [];
  head.writeUInt16LE(2, 2); head.writeUInt16LE(images.length, 4);
  let off = head.length;
  images.forEach((im, i) => {
    const blob = im.width > 64 && im.png ? im.png : dib(im), e = 6 + 16 * i;
    head[e] = im.width & 255; head[e + 1] = im.height & 255;
    head.writeUInt16LE(im.hot[0], e + 4); head.writeUInt16LE(im.hot[1], e + 6);
    head.writeUInt32LE(blob.length, e + 8); head.writeUInt32LE(off, e + 12);
    // Dword-aligned images: some loaders skip the pad byte of odd-sized RIFF chunks.
    const pad = Buffer.alloc(-blob.length & 3);
    off += blob.length + pad.length; body.push(blob, pad);
  });
  return Buffer.concat([head, ...body]);
}

function chunk(id, data) {
  const h = Buffer.alloc(8); h.write(id, 0, 'latin1'); h.writeUInt32LE(data.length, 4);
  return Buffer.concat([h, data, Buffer.alloc(data.length & 1)]);
}
const u32 = (a) => { const b = Buffer.alloc(a.length * 4); a.forEach((v, i) => b.writeUInt32LE(v, i * 4)); return b; };

// frames: Buffers from cur(); steps: [[frameIndex, jiffies]] with 1 jiffy = 1/60 s
function ani(frames, steps, title) {
  const text = (s) => Buffer.from(s + '\0', 'latin1');
  const body = Buffer.concat([
    Buffer.from('ACON', 'latin1'),
    chunk('LIST', Buffer.concat([Buffer.from('INFO', 'latin1'), chunk('INAM', text(title)), chunk('IART', text('GLITCH.exe'))])),
    chunk('anih', u32([36, frames.length, steps.length, 0, 0, 0, 0, 6, 3])),   // AF_ICON | AF_SEQUENCE
    chunk('rate', u32(steps.map((s) => s[1]))),
    chunk('seq ', u32(steps.map((s) => s[0]))),
    chunk('LIST', Buffer.concat([Buffer.from('fram', 'latin1'), ...frames.map((f) => chunk('icon', f))]))
  ]);
  return chunk('RIFF', body);
}

function readCur(b) {
  if (b.readUInt16LE(0) !== 0 || b.readUInt16LE(2) !== 2) throw new Error('not a cursor');
  const out = [];
  for (let i = 0; i < b.readUInt16LE(4); i++) {
    const e = 6 + 16 * i, w = b[e] || 256, h = b[e + 1] || 256, n = b.readUInt32LE(e + 8), o = b.readUInt32LE(e + 12);
    if (o + n > b.length) throw new Error('image outside file');
    const blob = b.subarray(o, o + n), png = blob.readUInt32BE(0) === 0x89504e47;
    const im = { width: w, height: h, hot: [b.readUInt16LE(e + 4), b.readUInt16LE(e + 6)], png: png ? blob : null };
    if (!png) {
      im.data = Buffer.alloc(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const s = 40 + (y * w + x) * 4, d = ((h - 1 - y) * w + x) * 4;
        im.data[d] = blob[s + 2]; im.data[d + 1] = blob[s + 1]; im.data[d + 2] = blob[s]; im.data[d + 3] = blob[s + 3];
      }
    }
    out.push(im);
  }
  return out;
}

function readAni(b) {
  if (b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'ACON') throw new Error('not an ANI');
  if (b.readUInt32LE(4) + 8 !== b.length) throw new Error('RIFF size mismatch');
  const out = { frames: [] }, ints = (d) => Array.from({ length: d.length / 4 }, (_, i) => d.readUInt32LE(i * 4));
  (function walk(p, end) {
    while (p + 8 <= end) {
      const id = b.toString('latin1', p, p + 4), n = b.readUInt32LE(p + 4), d = b.subarray(p + 8, p + 8 + n);
      if (id === 'LIST') { if (d.toString('latin1', 0, 4) === 'fram') walk(p + 12, p + 8 + n); }
      else if (id === 'icon') out.frames.push(readCur(d));
      else if (id === 'anih') out.header = ints(d);
      else if (id === 'rate') out.rate = ints(d);
      else if (id === 'seq ') out.seq = ints(d);
      p += 8 + n + (n & 1);
    }
  })(12, b.length);
  return out;
}

module.exports = { cur, ani, readCur, readAni };
