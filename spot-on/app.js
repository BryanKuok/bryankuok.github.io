/* ============================================================
   SPOT ON — turn an iPhone photo into a card with its shot data.
   Everything runs in the browser: the photo is never uploaded.

   Photo first: a quiet frame and a small credit line, in the spirit
   of a "Shot on iPhone" credit, so the picture is what people look at.
   ============================================================ */
(() => {
  'use strict';

  const SANS  = '"Inter", system-ui, -apple-system, sans-serif';

  /* ------------------------------------------------------------
     EXIF READER — JPEG (APP1) and HEIF/HEIC (Exif item), no libraries
     ------------------------------------------------------------ */
  const isTiffAt = (u8, i) =>
    (u8[i] === 0x49 && u8[i + 1] === 0x49 && u8[i + 2] === 0x2A && u8[i + 3] === 0x00) ||
    (u8[i] === 0x4D && u8[i + 1] === 0x4D && u8[i + 2] === 0x00 && u8[i + 3] === 0x2A);

  function findTiff(u8) {
    if (isTiffAt(u8, 0)) return 0;
    if (u8[0] === 0xFF && u8[1] === 0xD8) {
      let p = 2;
      while (p + 4 < u8.length && u8[p] === 0xFF) {
        const marker = u8[p + 1];
        if (marker === 0xDA || marker === 0xD9) break;
        const len = (u8[p + 2] << 8) | u8[p + 3];
        if (marker === 0xE1 && u8[p + 4] === 0x45 && u8[p + 5] === 0x78 && isTiffAt(u8, p + 10)) return p + 10;
        p += 2 + len;
      }
    }
    // HEIF: the Exif item holds "Exif\0\0" then a TIFF header
    for (let i = 0; i < u8.length - 10; i++) {
      if (u8[i] === 0x45 && u8[i + 1] === 0x78 && u8[i + 2] === 0x69 && u8[i + 3] === 0x66 &&
          u8[i + 4] === 0 && u8[i + 5] === 0 && isTiffAt(u8, i + 6)) return i + 6;
    }
    return -1;
  }

  // Apple stores some settings as binary property lists ("bplist00").
  // Reads dictionaries, arrays, strings, numbers and booleans.
  function bplist(u8, start, len) {
    const end = start + len;
    if (len < 40 || String.fromCharCode(...u8.subarray(start, start + 8)) !== 'bplist00') return null;
    const dv = new DataView(u8.buffer, u8.byteOffset);
    const t = end - 32;
    const offSize = u8[t + 6], refSize = u8[t + 7];
    const uint = (p, n) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + u8[p + i]; return v; };
    const count = uint(t + 8, 8), top = uint(t + 16, 8), table = start + uint(t + 24, 8);
    const seen = new Set();
    function obj(i) {
      if (i >= count || seen.has(i)) return null;
      let p = start + uint(table + i * offSize, offSize);
      if (p < start || p >= end) return null;
      const m = u8[p], hi = m >> 4, lo = m & 15;
      p++;
      const size = () => {
        if (lo !== 15) return lo;
        const n = 1 << (u8[p] & 15); const v = uint(p + 1, n); p += 1 + n; return v;
      };
      if (hi === 0) return lo === 9 ? true : lo === 8 ? false : null;
      if (hi === 1) { const n = 1 << lo; return n === 8 ? Number(dv.getBigInt64(p)) : uint(p, n); }
      if (hi === 2) return lo === 2 ? dv.getFloat32(p) : dv.getFloat64(p);
      if (hi === 5) { const n = size(); return String.fromCharCode(...u8.subarray(p, p + n)); }
      if (hi === 6) { const n = size(); let s = ''; for (let k = 0; k < n; k++) s += String.fromCharCode(dv.getUint16(p + k * 2)); return s; }
      if (hi === 10 || hi === 13) {
        const n = size();
        seen.add(i);
        const refs = (k) => uint(p + k * refSize, refSize);
        let out;
        if (hi === 10) out = Array.from({ length: n }, (_, k) => obj(refs(k)));
        else { out = {}; for (let k = 0; k < n; k++) out[obj(refs(k))] = obj(refs(n + k)); }
        seen.delete(i);
        return out;
      }
      return null;
    }
    try { return obj(top); } catch { return null; }
  }

  function readExif(buffer) {
    const u8 = new Uint8Array(buffer);
    const t = findTiff(u8);
    if (t < 0) return {};
    const dv = new DataView(buffer);
    const le = u8[t] === 0x49;
    const ok = (o, n) => t + o >= 0 && t + o + n <= u8.length;
    const u16 = (o) => dv.getUint16(t + o, le);
    const u32 = (o) => dv.getUint32(t + o, le);
    const i32 = (o) => dv.getInt32(t + o, le);
    const SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };

    function ifd(off) {
      const out = {};
      if (!off || !ok(off, 2)) return out;
      const n = u16(off);
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12;
        if (!ok(e, 12)) break;
        const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
        const size = (SIZE[type] || 0) * count;
        if (!size) continue;
        const vo = size <= 4 ? e + 8 : u32(e + 8);
        if (!ok(vo, size)) continue;
        let v;
        if (type === 2) {
          v = '';
          for (let j = 0; j < count; j++) { const c = u8[t + vo + j]; if (!c) break; v += String.fromCharCode(c); }
          v = v.trim();
        } else if (type === 3) {
          v = count === 1 ? u16(vo) : Array.from({ length: count }, (_, j) => u16(vo + j * 2));
        } else if (type === 4) {
          v = count === 1 ? u32(vo) : Array.from({ length: count }, (_, j) => u32(vo + j * 4));
        } else if (type === 9) {
          v = i32(vo);
        } else if (type === 7) {
          if (tag === 0x927C) v = { off: vo, len: size };   // maker note, read below
          else continue;
        } else if (type === 5 || type === 10) {
          const r = (j) => {
            const a = type === 5 ? u32(vo + j * 8) : i32(vo + j * 8);
            const b = type === 5 ? u32(vo + j * 8 + 4) : i32(vo + j * 8 + 4);
            return b ? a / b : 0;
          };
          v = count === 1 ? r(0) : Array.from({ length: count }, (_, j) => r(j));
        } else continue;
        out[tag] = v;
      }
      return out;
    }

    if (u16(2) !== 42) return {};
    const ifd0 = ifd(u32(4));
    const exif = ifd0[0x8769] ? ifd(ifd0[0x8769]) : {};
    const gps  = ifd0[0x8825] ? ifd(ifd0[0x8825]) : {};
    const first = (v) => Array.isArray(v) ? v[0] : v;
    const dms = (v, ref) => {
      if (!Array.isArray(v) || v.length < 3) return null;
      const deg = v[0] + v[1] / 60 + v[2] / 3600;
      return (ref === 'S' || ref === 'W') ? -deg : deg;
    };
    const lat = dms(gps[2], gps[1]), lon = dms(gps[4], gps[3]);

    // Apple's maker note holds two numbers older iPhones need for their HDR gain map
    function appleMaker(mk) {
      if (!mk || typeof mk !== 'object' || mk.len < 16) return null;
      const m = t + mk.off;
      if (String.fromCharCode(...u8.subarray(m, m + 9)) !== 'Apple iOS') return null;
      const mle = u8[m + 12] === 0x49;
      const out = {}, n = dv.getUint16(m + 14, mle);
      for (let i = 0; i < n && m + 16 + i * 12 + 12 <= u8.length; i++) {
        const e = m + 16 + i * 12;
        const tag = dv.getUint16(e, mle), type = dv.getUint16(e + 2, mle);
        // Photographic Style records: 0x40 (iOS 15–17) and 0x54 (iOS 18 on)
        if ((tag === 0x40 || tag === 0x54) && type === 7) {
          const len = dv.getUint32(e + 4, mle);
          if (len > 4 && m + dv.getUint32(e + 8, mle) + len <= u8.length) out[tag] = bplist(u8, m + dv.getUint32(e + 8, mle), len);
          continue;
        }
        if ((tag !== 33 && tag !== 48) || dv.getUint32(e + 4, mle) !== 1) continue;
        const vo = m + dv.getUint32(e + 8, mle);
        if (vo + 8 > u8.length) continue;
        if (type === 5) out[tag] = dv.getUint32(vo, mle) / (dv.getUint32(vo + 4, mle) || 1);
        if (type === 10) out[tag] = dv.getInt32(vo, mle) / (dv.getInt32(vo + 4, mle) || 1);
      }
      return out;
    }

    return {
      make: ifd0[0x010F] || '',
      model: ifd0[0x0110] || '',
      exposure: first(exif[0x829A]),
      fnumber: first(exif[0x829D]),
      iso: first(exif[0x8827]),
      bias: exif[0x9204],
      dateTime: exif[0x9003] || exif[0x9004] || ifd0[0x0132] || '',
      focal: first(exif[0x920A]),
      focal35: first(exif[0xA405]),
      zoom: first(exif[0xA404]),
      lensSpec: exif[0xA432],
      lensModel: exif[0xA434] || '',
      orientation: first(ifd0[0x0112]) || 1,
      maker: appleMaker(exif[0x927C]),
      gps: (lat != null && lon != null && (lat || lon)) ? { lat, lon } : null,
    };
  }

  /* ------------------------------------------------------------
     FORMATTING — written the way the iPhone Photos info sheet shows it
     ------------------------------------------------------------ */
  const num = (n, dp) => String(+n.toFixed(dp));

  // "iPhone 18 Pro back triple camera 6.93mm f/1.48" → "Main Camera — 24 mm ƒ1.48",
  // as the Photos app shows it. The camera is found from where its focal length sits
  // in the phone's lens range; the mm figure is that lens's own 35mm equivalent.
  function lensLabel(ex) {
    const s = ex.lensModel || '';
    const apple = /apple/i.test(ex.make) || /iphone|ipad/i.test(ex.model);
    if (!apple) return s;
    const spec = Array.isArray(ex.lensSpec) ? ex.lensSpec : [];
    const mm = parseFloat((/([\d.]+)\s*mm/i.exec(s) || [])[1]) || ex.focal || 0;
    const f = parseFloat((/f\/?\s*([\d.]+)/i.exec(s) || [])[1]) || ex.fnumber || 0;
    const ap = f ? ` ƒ${num(f, 2)}` : '';
    if (/front/i.test(s)) return `Front Camera${ap ? ' —' + ap : ''}`;
    if (!mm) return s;
    const near = (a, b) => a > 0 && b > 0 && Math.abs(a - b) < 0.15;
    const [lo, hi] = spec;
    let role = 'main';
    if (/triple/i.test(s)) role = near(mm, lo) ? 'ultra' : near(mm, hi) ? 'tele' : 'main';
    else if (/dual wide/i.test(s)) role = near(mm, lo) ? 'ultra' : 'main';
    else if (/dual/i.test(s)) role = near(mm, hi) && !near(mm, lo) ? 'tele' : 'main';
    else if (!/back camera/i.test(s)) role = mm < 3.2 ? 'ultra' : mm < 7.5 ? 'main' : 'tele';
    // The shot's 35mm equivalent, minus any zoom. Main cameras also have a 2× crop
    // mode that isn't counted as zoom, so halve until it's back in main-camera range.
    let eq = ex.focal35 && near(ex.focal, mm) ? ex.focal35 / (ex.zoom > 1 ? ex.zoom : 1) : 0;
    if (role === 'ultra') eq = 13;
    else if (role === 'main') { if (eq) while (eq > 36) eq /= 2; else eq = /pro/i.test(ex.model) ? 24 : 26; }
    else if (!eq) eq = mm < 12 ? 77 : 120;
    const name = { ultra: 'Ultra Wide Camera', main: 'Main Camera', tele: 'Telephoto Camera' }[role];
    return `${name} — ${Math.round(eq)} mm${ap}`;
  }

  // The Photographic Style the photo was taken with, only when it can be told
  // for certain. Newest iPhones write the style's name; iOS 15–17 wrote a
  // documented number; iOS 18's own number is only known for Standard (1).
  const OLD_STYLES = { 1: 'Standard', 2: 'Vibrant', 3: 'Rich Contrast', 4: 'Warm', 5: 'Cool' };
  function styleName(u8, ex) {
    const raw = window.FineHDR && FineHDR.heicItemByUri(u8, 'tag:apple.com,2026:photo:metadata:texture_styles');
    const named = raw && bplist(raw, 0, raw.length);
    if (named && typeof named.Preset === 'string' && named.Preset.trim()) {
      return named.Preset.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/\bBW\b|\bB W\b/g, 'B&W').trim();
    }
    const mk = ex.maker || {};
    const old = mk[0x40];
    if (old && typeof old === 'object' && OLD_STYLES[old._3 ?? old[3]]) return OLD_STYLES[old._3 ?? old[3]];
    const now = mk[0x54];
    if (now && typeof now === 'object' && (now[4] === 1 || now['4'] === 1)) return 'Standard';
    return '';
  }

  function deviceLabel(ex) {
    const make = (ex.make || '').trim(), model = (ex.model || '').trim();
    if (!model) return make;
    if (!make || model.toLowerCase().startsWith(make.toLowerCase().split(' ')[0])) return model;
    return `${make.replace(/\s*(corporation|co\.?,? ?ltd\.?|inc\.?)$/i, '')} ${model}`;
  }

  function fromExif(ex, img) {
    const f = ex.focal35 || ex.focal;
    const t = ex.exposure;
    let date = '';
    const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})/.exec(ex.dateTime || '');
    if (m && m[1] !== '0000') date = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
    const apple = /apple/i.test(ex.make) || /iphone|ipad/i.test(ex.model);
    const device = apple ? (ex.model || '').trim() : deviceLabel(ex);
    return {
      credit: device ? `Shot on ${device}` : '',
      lens: lensLabel(ex),
      focal: f ? `${ex.focal35 ? Math.round(f) : num(f, 1)} mm` : '',
      aperture: ex.fnumber ? `ƒ${num(ex.fnumber, 2)}` : '',
      shutter: t ? (t >= 1 ? `${num(t, 1)} s` : `1/${Math.round(1 / t)} s`) : '',
      iso: ex.iso ? String(ex.iso) : '',
      ev: typeof ex.bias === 'number' ? `${ex.bias > 0 ? '+' : ''}${num(ex.bias, 1)} ev` : '',
      date,
      resolution: resolutionOf(img),
    };
  }

  // Pixel size of the photo as opened (already turned upright). The Photos app
  // rounds megapixels down: 4032 × 3024 is "12 MP", 8064 × 6048 is "48 MP".
  function resolutionOf(img) {
    if (!img) return '';
    const { w, h } = dims(img);
    if (!w || !h) return '';
    return `${Math.floor(w * h / 1e6) || 1} MP • ${w} × ${h}`;
  }

  const formatGps = ({ lat, lon }) =>
    `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? 'E' : 'W'}`;

  const parseDate = (s) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(s || '');
    return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
  };
  const pad = (n) => String(n).padStart(2, '0');
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const fmt = {
    day:   (d) => DAYS[d.getDay()],
    long:  (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
    short: (d) => `${MONTHS[d.getMonth()].slice(0, 3)} ${d.getDate()}, ${d.getFullYear()}`,
    time:  (d) => `${(d.getHours() % 12) || 12}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`,
    iso:   (d) => `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())}`,
    stamp: (d) => `'${String(d.getFullYear()).slice(2)} ${pad(d.getMonth() + 1)} ${pad(d.getDate())}`,
  };

  /* ------------------------------------------------------------
     DRAWING HELPERS — card layouts are in units, 1000 wide
     ------------------------------------------------------------ */
  // iPhone photos use the Display P3 colour range. Drawing into a P3 canvas
  // (where supported) keeps those richer reds and greens instead of clipping to sRGB.
  const P3 = (() => {
    try {
      const x = document.createElement('canvas').getContext('2d', { colorSpace: 'display-p3' });
      return !!x && x.getContextAttributes && x.getContextAttributes().colorSpace === 'display-p3';
    } catch { return false; }
  })();
  const ctx2d = (c, opts = {}) => c.getContext('2d', P3 ? { ...opts, colorSpace: 'display-p3' } : opts);

  function dims(src) { return { w: src.naturalWidth || src.width, h: src.naturalHeight || src.height }; }

  function rr(ctx, x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  const HAS_LS = 'letterSpacing' in CanvasRenderingContext2D.prototype;
  const fontOf = (o, size) => `${o.weight || 400} ${size}px ${SANS}`;

  // One line of text, shrunk to fit `max` if given. Returns its width.
  function text(ctx, str, x, y, o) {
    if (!str) return 0;
    let size = o.size;
    ctx.font = fontOf(o, size);
    if (HAS_LS) ctx.letterSpacing = `${o.ls || 0}px`;
    if (o.max) while (ctx.measureText(str).width > o.max && size > 6) { size *= 0.95; ctx.font = fontOf(o, size); }
    ctx.fillStyle = o.color;
    ctx.textAlign = o.align || 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(str, x, y);
    const w = ctx.measureText(str).width;
    if (HAS_LS) ctx.letterSpacing = '0px';
    return w;
  }
  /* A map pin drawn before the location. It sits on the text's baseline and is
     about as tall as a capital letter, so it reads as part of the line. */
  const pinW = (o) => o.size * 0.62 + o.size * 0.42;   // pin plus the gap after it
  function pin(ctx, x, base, o, color) {
    const h = o.size * 0.86, r = o.size * 0.31, cx = x + r, cy = base - h + r;
    ctx.beginPath();
    ctx.moveTo(cx, base);
    ctx.bezierCurveTo(cx - r * 0.3, base - h * 0.3, cx - r, cy + r * 0.7, cx - r, cy);
    ctx.arc(cx, cy, r, Math.PI, 0);
    ctx.bezierCurveTo(cx + r, cy + r * 0.7, cx + r * 0.3, base - h * 0.3, cx, base);
    ctx.closePath();
    ctx.moveTo(cx + r * 0.42, cy);
    ctx.arc(cx, cy, r * 0.42, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill('evenodd');
  }
  // Text with a pin before it, honouring left / centre / right alignment
  function pinText(ctx, str, x, y, o) {
    if (!str) return 0;
    const pw = pinW(o), max = o.max ? o.max - pw : 0;
    let size = o.size;
    while (max && measure(ctx, str, { ...o, size }) > max && size > 6) size *= 0.95;
    const so = { ...o, size };
    const tw = measure(ctx, str, so), all = pw * size / o.size + tw;
    const left = o.align === 'center' ? x - all / 2 : o.align === 'right' ? x - all : x;
    pin(ctx, left, y, so, o.color);
    text(ctx, str, left + pw * size / o.size, y, { ...so, align: 'left', max: 0 });
    return all;
  }
  function measure(ctx, str, o) {
    if (!str) return 0;
    ctx.font = fontOf(o, o.size);
    if (HAS_LS) ctx.letterSpacing = `${o.ls || 0}px`;
    const w = ctx.measureText(str).width;
    if (HAS_LS) ctx.letterSpacing = '0px';
    return w;
  }

  // The photo, with optional rounded corners and a soft shadow
  function drawPhoto(ctx, src, p, S) {
    ctx.save();
    if (S.lift) {
      const k = ctx.getTransform().a;
      ctx.shadowColor = 'rgba(0,0,0,0.35)'; ctx.shadowBlur = 50 * k; ctx.shadowOffsetY = 18 * k;
      rr(ctx, p.x, p.y, p.w, p.h, S.photoR); ctx.fillStyle = '#000'; ctx.fill();
      ctx.shadowColor = 'transparent';
    }
    rr(ctx, p.x, p.y, p.w, p.h, S.photoR);
    ctx.clip();
    ctx.drawImage(src, p.x, p.y, p.w, p.h);
    ctx.restore();
  }

  // A soft blurred copy of the photo covering W×H. The photo is shrunk in steps to
  // a tiny image, then enlarged again by doubling, which comes out smooth with no
  // blocky patches in every browser. Returns its average brightness.
  // A soft, colourful blur of the photo filling the card, like a frosted
  // backdrop. Made small (where blurring is cheap), smoothed with several
  // averaging passes so there are no blotches, given a little extra colour,
  // then scaled up in steps. Returns the backdrop's brightness (0–1).
  function blurCover(ctx, src, W, H) {
    const { w: iw, h: ih } = dims(src);
    const scale = Math.max(W / iw, H / ih), sw = W / scale, sh = H / scale;
    const make = (w, h) => {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
      const x = c.getContext('2d', { willReadFrequently: true });
      x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
      return [c, x];
    };
    const sw0 = 36, sh0 = Math.max(6, Math.round(36 * H / W));
    // The small copy reaches a little past the card, so the blur at the
    // edges is made from real colour; only its middle is used
    const pad = 5;
    const [c, x] = make(sw0 + pad * 2, sh0 + pad * 2);
    x.drawImage(src, (iw - sw) / 2, (ih - sh) / 2, sw, sh, 0, 0, c.width, c.height);
    // Box blur, three rounds each way: close to a Gaussian
    const [t, tx] = make(c.width, c.height);
    const pass = (dx, dy) => {
      tx.globalAlpha = 1; tx.clearRect(0, 0, t.width, t.height);
      tx.drawImage(c, 0, 0);
      const n = 7;
      for (let k = 0; k < n; k++) { tx.globalAlpha = 1 / (k + 2); tx.drawImage(c, (k - 3) * dx, (k - 3) * dy); }
      x.clearRect(0, 0, c.width, c.height); x.drawImage(t, 0, 0);
    };
    for (let r = 0; r < 3; r++) { pass(1.4, 0); pass(0, 1.4); }
    // A little more colour, so it reads as the photo rather than grey
    const img = x.getImageData(0, 0, c.width, c.height), d = img.data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const l = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11;
      for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, l + (d[i + k] - l) * 1.5));
      sum += l;
    }
    x.putImageData(img, 0, 0);
    // Scale up in steps for a smooth result
    let cur = c;
    while (cur.width < 600) {
      const [n, nx] = make(cur.width * 2, cur.height * 2);
      nx.drawImage(cur, 0, 0, n.width, n.height);
      cur = n;
    }
    ctx.save();
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    const f = cur.width / c.width;
    ctx.drawImage(cur, pad * f, pad * f, sw0 * f, sh0 * f, 0, 0, W, H);
    ctx.restore();
    return sum / (d.length / 4) / 255;
  }

  /* ------------------------------------------------------------
     BACKGROUNDS — paint the whole canvas; return the brightness text sits on
     ------------------------------------------------------------ */
  const LOOKS = {
    light: { name: 'White', paint(ctx, W, H) { ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, W, H); return 1; } },
    dark:  { name: 'Black', paint(ctx, W, H) { ctx.fillStyle = '#0E0E0F'; ctx.fillRect(0, 0, W, H); return 0; } },
    blur:  { name: 'Blur', lift: true, paint(ctx, W, H, src) {
      const l = blurCover(ctx, src, W, H);
      // A light veil keeps the credit readable while the colour shows through
      ctx.fillStyle = l > 0.6 ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.2)';
      ctx.fillRect(0, 0, W, H);
      return l > 0.6 ? Math.min(1, l + 0.12) : l * 0.8;
    } },
  };

  /* ------------------------------------------------------------
     STYLES — layout(aspect, v) → { h, photo } in units; draw(ctx, L, src, v, S)
     Type is small and quiet on purpose: the photo is the subject.
     ------------------------------------------------------------ */
  // Type sizes in card units (the card is 1000 wide). The text size slider
  // scales type and the spacing around it together, so a bigger setting still
  // looks composed rather than crowded.
  const BASE = {
    credit: { size: 24, weight: 500 },
    specs:  { size: 18, weight: 400, ls: 0.3 },
    meta:   { size: 16, weight: 400, ls: 0.2 },
  };
  const scaled = (o, k) => ({ ...o, size: o.size * k, ls: (o.ls || 0) * k });
  function type() {
    const k = state.textScale;
    return { k, credit: scaled(BASE.credit, k), specs: scaled(BASE.specs, k), meta: scaled(BASE.meta, k) };
  }

  /* Side layout: for a portrait photo on a landscape card (a 16:9 video frame,
     say), the details sit to the right of the photo instead of under it.
     Units: the photo column is 1000 tall; the width follows the text. */
  const mctx = document.createElement('canvas').getContext('2d');
  function sideLayout(a, v, m) {
    const T = type(), k = T.k;
    const ph = 1000 - m * 2, pw = ph * a;
    const lines = [
      v.credit && { t: v.credit, o: T.credit, c: 'ink', lh: 40 * k },
      v.specs && { t: v.specs, o: T.specs, c: 'muted', lh: 34 * k, gap: v.credit ? 10 * k : 0 },
      ...v.metaList.map((t, i) => ({ t, o: T.meta, c: 'faint', lh: 28 * k, gap: i === 0 && (v.credit || v.specs) ? 14 * k : 0 })),
      v.place && { t: v.place, o: T.meta, c: 'faint', lh: 28 * k, pin: true, gap: v.metaList.length ? 0 : (v.credit || v.specs) ? 14 * k : 0 },
    ].filter(Boolean);
    const maxW = 640;
    const tw = lines.length ? Math.min(maxW, Math.max(...lines.map((l) => measure(mctx, l.t, l.o) + (l.pin ? pinW(l.o) : 0)))) : 0;
    const gap = lines.length ? 72 * Math.sqrt(k) : 0;
    const x = m + pw + gap;
    return { side: true, w: x + tw + m, h: 1000, k, lines, tx: x, tw: maxW, photo: { x: m, y: m, w: pw, h: ph } };
  }
  // Draws the side text: centred on the photo, or (split) credit at the top, the rest at the bottom
  function drawSide(ctx, L, S, split) {
    const p = L.photo;
    const draw = (ls, y) => { for (const l of ls) { y += (l.gap || 0) + l.lh; (l.pin ? pinText : text)(ctx, l.t, L.tx, y - 8 * L.k, { ...l.o, color: S[l.c], max: L.tw }); } };
    const tall = (ls) => ls.reduce((t, l) => t + (l.gap || 0) + l.lh, 0);
    if (split && L.lines.length > 1 && L.lines[0].c === 'ink') {
      const [head, ...rest] = L.lines;
      draw([head], p.y - 4 * L.k);
      draw(rest.map((l, i) => (i === 0 ? { ...l, gap: 0 } : l)), p.y + p.h - tall(rest.map((l, i) => (i === 0 ? { ...l, gap: 0 } : l))) + 6 * L.k);
    } else {
      draw(L.lines, p.y + (p.h - tall(L.lines)) / 2);
    }
  }

  const STYLES = [
    {
      id: 'centered', name: 'Centered',
      layout(a, v, side) {
        if (side) return sideLayout(a, v, 48);
        const T = type(), k = T.k;
        const m = 48, pw = 1000 - m * 2, ph = pw / a;
        const lines = [
          v.credit && { t: v.credit, o: T.credit, c: 'ink', lh: 34 * k },
          v.specs && { t: v.specs, o: T.specs, c: 'muted', lh: 30 * k },
          v.meta && { t: v.meta, o: T.meta, c: 'faint', lh: 26 * k },
          v.place && { t: v.place, o: T.meta, c: 'faint', lh: 26 * k, pin: true },
        ].filter(Boolean);
        const block = lines.length ? (44 + 40) * Math.sqrt(k) + lines.reduce((t, l) => t + l.lh, 0) : m;
        return { h: m + ph + block, k, lines, photo: { x: m, y: m, w: pw, h: ph } };
      },
      draw(ctx, L, src, v, S) {
        drawPhoto(ctx, src, L.photo, S);
        if (L.side) return drawSide(ctx, L, S, false);
        let y = L.photo.y + L.photo.h + 44 * Math.sqrt(L.k);
        for (const l of L.lines) {
          y += l.lh;
          (l.pin ? pinText : text)(ctx, l.t, 500, y - 8 * L.k, { ...l.o, color: S[l.c], align: 'center', max: 900 });
        }
      },
    },
    {
      id: 'split', name: 'Split',
      layout(a, v, side) {
        if (side) return sideLayout(a, v, 40);
        const T = type(), k = T.k;
        const m = 40, pw = 1000 - m * 2, ph = pw / a;
        // Left column: credit (or the settings, if there's no credit), then meta, then place
        const left = [v.credit || v.specs, v.meta, v.place].filter(Boolean).length;
        const bar = !left ? m : [96, 96, 118, 150][left] * k;
        return { h: m + ph + bar, m, bar, left, k, T, photo: { x: m, y: m, w: pw, h: ph } };
      },
      draw(ctx, L, src, v, S) {
        drawPhoto(ctx, src, L.photo, S);
        if (L.side) return drawSide(ctx, L, S, true);
        const { T, k } = L;
        const top = L.photo.y + L.photo.h, lx = L.m + 2, rx = 1000 - L.m - 2;
        const ys = [top + (L.left > 1 ? 52 : 57) * k, top + 84 * k, top + 112 * k];
        const right = v.credit ? v.specs : '';
        const rw = Math.min(520, measure(ctx, right, T.specs));
        text(ctx, right, rx, ys[0], { ...T.specs, color: S.muted, align: 'right', max: 520 });
        const max = v.credit ? rx - lx - (rw ? rw + 40 : 0) : rx - lx;
        // No credit: the settings take the left side
        const head = v.credit ? [v.credit, T.credit, S.ink] : v.specs ? [v.specs, T.specs, S.muted] : null;
        let i = 0;
        if (head) text(ctx, head[0], lx, ys[i++], { ...head[1], color: head[2], max });
        if (v.meta) text(ctx, v.meta, lx, ys[i++], { ...T.meta, color: S.faint, max: i > 1 ? rx - lx : max });
        if (v.place) pinText(ctx, v.place, lx, ys[i], { ...T.meta, color: S.faint, max: i > 0 ? rx - lx : max });
      },
    },
    {
      id: 'onphoto', name: 'On photo', bleed: true,
      layout(a) { const ph = 1000 / a; return { h: ph, photo: { x: 0, y: 0, w: 1000, h: ph } }; },
      draw(ctx, L, src, v, S) {
        const T = type(), k = T.k;
        const p = L.photo, b = p.y + p.h;
        ctx.save();
        rr(ctx, p.x, p.y, p.w, p.h, S.photoR); ctx.clip();
        ctx.drawImage(src, p.x, p.y, p.w, p.h);
        const lines = [
          v.place && [v.place, T.meta, 0.72, 30, true],
          v.meta && [v.meta, T.meta, 0.72, 30],
          v.specs && [v.specs, T.specs, 0.82, 30],
          v.credit && [v.credit, T.credit, 1, 36],
        ].filter(Boolean);
        if (lines.length) {
          // A gentle shade, only as tall as the text needs
          if (!S.gain) {
            const gh = Math.min(p.h, (90 + lines.length * 40) * k);
            const g = ctx.createLinearGradient(0, b - gh, 0, b);
            g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.38)');
            ctx.fillStyle = g; ctx.fillRect(p.x, b - gh, p.w, gh);
          }
          let y = b - 40 * Math.sqrt(k);
          for (const [t, o, a, lh, isPin] of lines) {
            (isPin ? pinText : text)(ctx, t, 44, y, { ...o, color: S.onPhoto(a), max: 912 });
            y -= lh * k;
          }
        }
        ctx.restore();
      },
    },
  ];
  const styleById = Object.fromEntries(STYLES.map((t) => [t.id, t]));

  /* ------------------------------------------------------------
     STATE
     ------------------------------------------------------------ */
  const state = {
    full: null, prev: null, name: 'photo', url: null,
    style: 'centered', look: 'light', shape: 0, ratio: 0,
    hdr: null, keepHdr: true, textScale: 1.4,
    show: {
      credit: true, by: true, lens: false,
      focal: true, aperture: true, shutter: true, iso: true, ev: false,
      date: false, time: false, location: false, resolution: true, style: false,
    },
    d: { credit: '', by: '', lens: '', focal: '', aperture: '', shutter: '', iso: '', ev: '', date: '', location: '', resolution: '', style: '' },
    gps: null,
    found: null,   // details the photo's metadata filled in; null shows every row
  };

  // What goes on the card, after the switches
  function view() {
    const { d, show } = state;
    const on = (k) => (show[k] && (d[k] || '').trim()) || '';
    const by = on('by');
    const credit = [on('credit'), by && `by ${by}`].filter(Boolean).join(' ');
    const specs = [on('focal'), on('aperture'), on('shutter'), on('iso') && `ISO ${on('iso')}`, on('ev')].filter(Boolean).join('    ');
    const when = parseDate(d.date);
    const metaList = [
      on('lens'),
      show.date && when ? fmt.long(when) : '',
      show.time && when ? fmt.time(when) : '',
      on('style'),
      on('resolution'),
    ].filter(Boolean);
    return { credit, specs, meta: metaList.join('  ·  '), metaList, place: on('location') };
  }

  /* ------------------------------------------------------------
     RENDER
     ------------------------------------------------------------ */
  const CARD_R = [0, 44];   // card corners: square, rounded rectangle
  const PHOTO_R = [0, 12];  // the photo's corners follow the card's

  // With `gain`, draws the HDR gain map instead: the same layout, the photo's gain
  // map where the photo is, and "no change" everywhere else (frame and text).
  function renderTo(canvas, src, { maxLong, maxArea = 16e6, native = false, style = state.style, gain = null }) {
    const sty = styleById[style], look = LOOKS[state.look];
    const v = view();
    const { w: iw, h: ih } = dims(src);
    // A portrait photo on a landscape card puts the details beside it
    const side = state.ratio > 1 && iw < ih;
    const L = sty.layout(iw / ih, v, side);
    const lw = L.w || 1000;
    let cw = lw, ch = L.h, ox = 0, oy = 0;
    if (state.ratio) {
      const padK = sty.bleed ? 1 : 1.06;
      const gw = lw * padK, gh = L.h * padK;
      if (gw / gh > state.ratio) { cw = gw; ch = gw / state.ratio; } else { ch = gh; cw = gh * state.ratio; }
      ox = (cw - lw) / 2; oy = (ch - L.h) / 2;
    }
    let s = native ? Math.max(iw / L.photo.w, 2400 / Math.max(cw, ch)) : maxLong / Math.max(cw, ch);
    s = Math.min(s, maxLong / Math.max(cw, ch), Math.sqrt(maxArea / (cw * ch)));
    if (gain) s *= gain.scale;
    const W = Math.max(1, Math.round(cw * s)), H = Math.max(1, Math.round(ch * s));
    canvas.width = W; canvas.height = H;
    const ctx = gain ? canvas.getContext('2d') : ctx2d(canvas);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.save();
    const R = CARD_R[state.shape];
    if (R) { rr(ctx, 0, 0, W, H, R * s); ctx.clip(); }
    const photoR = sty.bleed && !state.ratio ? 0 : PHOTO_R[state.shape];
    let S;
    if (gain) {
      const n = `rgb(${gain.neutral.join(',')})`;
      ctx.fillStyle = n; ctx.fillRect(0, 0, W, H);
      S = { photoR, lift: false, gain: true, ink: n, muted: n, faint: n, onPhoto: () => n };
    } else {
      const dark = look.paint(ctx, W, H, state.prev || src) < 0.55;
      S = {
        photoR,
        lift: look.lift && !(sty.bleed && !state.ratio),
        ink:   dark ? 'rgba(255,255,255,0.94)' : 'rgba(17,17,17,0.92)',
        muted: dark ? 'rgba(255,255,255,0.62)' : 'rgba(17,17,17,0.56)',
        faint: dark ? 'rgba(255,255,255,0.46)' : 'rgba(17,17,17,0.42)',
        onPhoto: (a) => `rgba(255,255,255,${a})`,
      };
    }
    ctx.setTransform(s, 0, 0, s, ox * s, oy * s);
    sty.draw(ctx, L, gain ? gain.img : src, v, S);
    ctx.restore();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    return canvas;
  }

  /* ------------------------------------------------------------
     APP UI
     ------------------------------------------------------------ */
  const $ = (sel) => document.querySelector(sel);
  const app = document.body;
  const fileInput = $('#file');
  const preview = $('#preview');
  const previewHdr = $('#previewHdr');
  const stage = $('#stage');
  const status = $('#status');
  const saveBtn = $('#save');

  /* ---- Style tiles with live thumbnails ---- */
  const thumbs = {};
  STYLES.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tile';
    b.setAttribute('aria-pressed', String(state.style === t.id));
    const c = document.createElement('canvas');
    c.setAttribute('aria-hidden', 'true');
    const n = document.createElement('span');
    n.textContent = t.name;
    b.append(c, n);
    b.addEventListener('click', () => {
      state.style = t.id;
      $('#styles').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      changed();
    });
    $('#styles').append(b);
    thumbs[t.id] = c;
  });

  /* ---- Segmented controls ---- */
  function seg(el, name, options, get, set) {
    el.classList.add('seg');
    el.setAttribute('role', 'radiogroup');
    options.forEach(([val, label, icon]) => {
      const l = document.createElement('label');
      const i = document.createElement('input');
      i.type = 'radio'; i.name = name; i.value = String(val);
      i.checked = get() === val;
      i.addEventListener('change', () => { set(val); changed(); });
      const s = document.createElement('span');
      if (icon) s.insertAdjacentHTML('beforeend', icon);
      const t = document.createElement('b');
      t.textContent = label;
      s.append(t);
      l.append(i, s);
      el.append(l);
    });
  }
  const dot = (fill) => `<i class="seg__dot" style="background:${fill}"></i>`;
  seg($('#look'), 'look', [
    ['light', 'White', dot('#fff')], ['dark', 'Black', dot('#0E0E0F')], ['blur', 'Blur', dot('linear-gradient(135deg,#7B4F8E,#EE8A5E)')],
  ], () => state.look, (v) => { state.look = v; });
  const cornerIcon = (r) => `<svg viewBox="0 0 22 16" width="22" height="16" aria-hidden="true"><rect x="1.5" y="1.5" width="19" height="13" rx="${r}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`;
  seg($('#shape'), 'shape', [[0, 'Square', cornerIcon(0)], [1, 'Rounded', cornerIcon(4.5)]], () => state.shape, (v) => { state.shape = v; });
  seg($('#ratio'), 'ratio', [[0, 'Original'], [1, '1:1'], [0.8, '4:5'], [0.5625, '9:16'], [16 / 9, '16:9']], () => state.ratio, (v) => { state.ratio = v; });
  // Text size: scales the card's type; 100% is the original small credit
  // Stops for common uses: prints and screens viewed up close, a phone feed post,
  // and a full-screen Story. The slider snaps to them when it comes near.
  const STOPS = [[1, 'Print'], [1.4, 'Feed'], [1.9, 'Story']];
  const sizeIn = $('#textSize'), sizeOut = $('#textSizeOut'), stopsEl = $('#textStops');
  const lo = +sizeIn.min, hi = +sizeIn.max;
  const stopBtns = STOPS.map(([v, name]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = name;
    b.style.setProperty('--f', String((v - lo) / (hi - lo)));
    b.addEventListener('click', () => setSize(v));
    stopsEl.append(b);
    return [v, b];
  });
  function showSize(v) {
    sizeIn.value = String(v);
    const at = STOPS.find(([s]) => Math.abs(s - v) < 0.001);
    sizeOut.textContent = at ? `${at[1]} · ${Math.round(v * 100)}%` : `${Math.round(v * 100)}%`;
    stopBtns.forEach(([s, b]) => b.setAttribute('aria-pressed', String(Math.abs(s - v) < 0.001)));
  }
  function setSize(v) {
    state.textScale = v;
    showSize(v);
    changed();
  }
  sizeIn.value = String(state.textScale);
  sizeIn.addEventListener('input', () => {
    let v = +sizeIn.value;
    const near = STOPS.find(([s]) => Math.abs(s - v) <= 0.06);
    if (near) v = near[0];
    setSize(v);
  });

  seg($('#hdr'), 'hdr', [[true, 'On'], [false, 'Off']], () => state.keepHdr, (v) => { state.keepHdr = v; });

  // HDR is only offered for photos that have it, and only square cards can keep it
  function syncHdr() {
    $('#hdrBox').hidden = !state.hdr;
    if (!state.hdr) return;
    const hint = $('#hdrHint');
    $('#hdr').classList.toggle('is-off', state.shape > 0);
    hint.textContent = !state.keepHdr ? 'Saves a standard photo.'
      : state.shape > 0 ? 'Rounded cards save as PNG, which can’t hold HDR. Choose Square to keep it.'
      : 'Bright highlights stay bright on HDR screens. The frame and text stay at normal brightness.';
  }

  /* ---- Details: one row per item, its value plus a switch ---- */
  const ROWS = [
    ['Credit', [
      ['credit', 'Shot on', 'Shot on iPhone'],
      ['by', 'By', 'Your name'],
    ]],
    ['Camera settings', [
      ['focal', 'Focal length', '24 mm'],
      ['aperture', 'Aperture', 'ƒ1.8'],
      ['shutter', 'Shutter speed', '1/60 s'],
      ['iso', 'ISO', '250'],
      ['ev', 'Exposure', '0 ev'],
      ['lens', 'Lens', 'Main Camera — 24 mm ƒ1.48'],
    ]],
    ['When & where', [
      ['date', 'Date', '', 'datetime-local'],
      ['time', 'Time', null],
      ['location', 'Location', 'Where was this?', 'gps'],
    ]],
    ['Photo', [
      ['style', 'Photographic Style', 'Standard'],
      ['resolution', 'Resolution', '12 MP • 4032 × 3024'],
    ]],
  ];
  const rows = {}, switches = {}, inputs = {}, tags = {};
  let gpsBtn = null, timeHint = null;

  ROWS.forEach(([group, items]) => {
    const g = document.createElement('fieldset');
    g.className = 'group';
    const lg = document.createElement('legend');
    lg.textContent = group;
    g.append(lg);
    items.forEach(([key, label, placeholder, kind]) => {
      const row = document.createElement('div');
      row.className = 'field';
      let extra = null;
      const sw = document.createElement('label');
      sw.className = 'switch';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = state.show[key];
      cb.setAttribute('aria-label', `Show ${label.toLowerCase()} on the card`);
      cb.addEventListener('change', () => { state.show[key] = cb.checked; autoOff.delete(key); changed(); });
      sw.append(cb, document.createElement('span'));

      const body = document.createElement('div');
      body.className = 'field__body';
      const name = document.createElement('span');
      name.className = 'field__label';
      name.textContent = label;
      const tag = document.createElement('span');
      tag.className = 'field__tag';
      tag.textContent = 'Not in photo';
      tag.title = 'This photo’s metadata doesn’t include it. Type it in to add it.';
      tag.hidden = true;
      name.append(tag);
      body.append(name);

      if (placeholder !== null) {
        const inp = document.createElement('input');
        inp.className = 'field__input';
        inp.type = kind === 'datetime-local' ? 'datetime-local' : 'text';
        inp.placeholder = inp.dataset.hint = placeholder;
        inp.setAttribute('aria-label', label);
        if (key === 'iso') inp.inputMode = 'numeric';
        inp.addEventListener('input', () => {
          state.d[key] = inp.value;
          if (key === 'by') { batch.by = inp.value; batch.items.forEach((it) => { if (it.d) it.d.by = inp.value; }); }
          if (inp.value.trim() && !state.show[key]) { state.show[key] = true; cb.checked = true; autoOff.delete(key); }
          changed();
        });
        inputs[key] = inp;
        if (kind === 'gps') {
          const wrap = document.createElement('div');
          wrap.className = 'field__inline';
          gpsBtn = document.createElement('button');
          gpsBtn.type = 'button';
          gpsBtn.className = 'chip-btn';
          inp.classList.add('has-chip');
          gpsBtn.textContent = 'Use GPS';
          gpsBtn.hidden = true;
          gpsBtn.addEventListener('click', () => {
            if (!state.gps) return;
            state.d.location = inp.value = formatGps(state.gps);
            state.show.location = cb.checked = true;
            changed();
          });
          body.append(inp);
          extra = gpsBtn;
        } else body.append(inp);
      } else {
        timeHint = document.createElement('span');
        timeHint.className = 'field__hint';
        body.append(timeHint);
      }
      row.append(body, ...(extra ? [extra] : []), sw);
      g.append(row);
      rows[key] = row; switches[key] = cb; tags[key] = tag;
    });
    $('#fields').append(g);
  });

  // Details that only come from the photo's metadata. A row the photo
  // couldn't fill gets a "Not in photo" tag, an empty field and its switch off.
  const FROM_PHOTO = new Set(['credit', 'lens', 'focal', 'aperture', 'shutter', 'iso', 'ev', 'date', 'time', 'style', 'resolution']);
  const missing = (k) => !!state.found && FROM_PHOTO.has(k) && !state.found.has(k);
  // Switches turned off only because the photo lacked the detail; they come
  // back on for a photo that has it, unless you've touched them since
  const autoOff = new Set();
  function applyFound() {
    for (const k of FROM_PHOTO) {
      if (missing(k)) { if (state.show[k]) { state.show[k] = false; autoOff.add(k); } }
      else if (autoOff.has(k)) { state.show[k] = true; autoOff.delete(k); }
    }
  }
  function syncFields() {
    for (const [k, row] of Object.entries(rows)) {
      const miss = missing(k);
      tags[k].hidden = !miss;
      switches[k].checked = !!state.show[k];
      const inp = inputs[k];
      if (inp) inp.placeholder = miss ? '' : inp.dataset.hint;
    }
    for (const [k, row] of Object.entries(rows)) {
      const val = k === 'time' ? state.d.date : state.d[k];
      row.classList.toggle('is-empty', !String(val || '').trim());
      row.classList.toggle('is-off', !state.show[k]);
    }
    const when = parseDate(state.d.date);
    timeHint.textContent = when ? fmt.time(when) : 'Set a date first';
  }
  const fillInputs = () => Object.entries(inputs).forEach(([k, el]) => { el.value = state.d[k] || ''; });

  /* ---- Drawing ---- */
  let frame = 0, thumbTimer = 0;
  function changed() {
    remember();
    if (ready) resetSave();
    syncFields();
    syncHdr();
    draw();
  }
  function draw({ thumbsToo = true } = {}) {
    if (!state.prev) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const box = stage.getBoundingClientRect();
      // Zoomed in, the card is drawn with more pixels so the text stays crisp
      const zk = zoomedDraw();
      const long = Math.min(zk > 1 ? 4096 : 2400, Math.round(Math.max(box.width, box.height, 480) * Math.min(devicePixelRatio || 1, 2) * zk));
      renderTo(preview, state.prev, { maxLong: long });
      queueHdrPreview(long);
    });
    if (thumbsToo) { clearTimeout(thumbTimer); thumbTimer = setTimeout(drawThumbs, 200); }
  }
  /* ---- HDR preview ----
     A canvas only shows standard brightness, so when the card will be saved
     as HDR, the preview is also made as an HDR JPEG (the same gain map
     the saved card gets) and shown as an image over the canvas. HDR screens
     then show the highlights glowing, as the saved card will. */
  let hdrTimer = 0, hdrJob = 0, hdrUrl = '';
  const toBlob = (cv, t, q) => new Promise((r, no) => cv.toBlob((b) => (b ? r(b) : no(new Error('encode'))), t, q));
  function placeHdr() {
    Object.assign(previewHdr.style, {
      left: preview.offsetLeft + 'px', top: preview.offsetTop + 'px',
      width: preview.offsetWidth + 'px', height: preview.offsetHeight + 'px',
    });
  }
  function hideHdr() { previewHdr.classList.remove('is-on'); }
  function queueHdrPreview(long) {
    hideHdr();
    clearTimeout(hdrTimer);
    const job = ++hdrJob;
    if (!state.hdr || !state.keepHdr || state.shape > 0 || !state.prev) return;
    hdrTimer = setTimeout(async () => {
      try {
        const g = renderTo(document.createElement('canvas'), state.prev, { maxLong: long, gain: state.hdr });
        const [base, gain] = await Promise.all([toBlob(preview, 'image/jpeg', 0.92), toBlob(g, 'image/jpeg', 0.9)]);
        if (job !== hdrJob) return;
        const out = FineHDR.assemble(new Uint8Array(await base.arrayBuffer()), new Uint8Array(await gain.arrayBuffer()), state.hdr.meta);
        const url = URL.createObjectURL(new Blob([out], { type: 'image/jpeg' }));
        previewHdr.src = url;
        await previewHdr.decode();
        if (hdrUrl) URL.revokeObjectURL(hdrUrl);
        hdrUrl = url;
        if (job !== hdrJob) return;
        placeHdr();
        previewHdr.classList.add('is-on');
      } catch { hideHdr(); }
    }, 300);
  }

  function drawThumbs() {
    if (!state.prev) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    STYLES.forEach((t) => renderTo(thumbs[t.id], state.prev, { maxLong: Math.round(200 * dpr), style: t.id }));
  }

  let toastTimer = 0;
  function setStatus(msg, isError) {
    clearTimeout(toastTimer);
    status.textContent = msg || '';
    status.classList.toggle('is-error', !!isError);
    status.hidden = !msg;
    if (msg && !isError && app.classList.contains('is-ready')) toastTimer = setTimeout(() => { status.hidden = true; }, 6000);
  }

  function scaleDown(src, maxLong) {
    const { w, h } = dims(src);
    const k = Math.min(1, maxLong / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.round(w * k); c.height = Math.round(h * k);
    const x = ctx2d(c);
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  /* ---- Photos: one or many, each with its own design ----
     Every photo keeps its own details, location, design (style, background,
     shape, size, text size, HDR) and which details are switched on. New
     photos start from the design on screen when they're added; "Use this
     design for all photos" copies one across. Only your "By" name is shared.
     Only the photo on screen and its neighbours stay decoded, so a long
     batch doesn't run an iPhone out of memory. */
  const DESIGN = ['style', 'look', 'shape', 'ratio', 'textScale', 'keepHdr'];
  const designOf = () => Object.fromEntries(DESIGN.map((k) => [k, state[k]]));
  // Copy the settings on screen into the photo on screen
  function remember() {
    const it = batch.items[batch.at];
    if (!it || state.full !== it.full) return;
    it.design = designOf();
    it.show = { ...state.show };
    it.autoOff = new Set(autoOff);
  }
  // Start a photo from the settings on screen
  const seed = (it) => Object.assign(it, { design: designOf(), show: { ...state.show }, autoOff: new Set(autoOff) });
  // Put the panel's controls in step with the settings
  function syncControls() {
    $('#styles').querySelectorAll('.tile').forEach((b, i) => b.setAttribute('aria-pressed', String(STYLES[i].id === state.style)));
    for (const [id, v] of [['look', state.look], ['shape', state.shape], ['ratio', state.ratio], ['hdr', state.keepHdr]]) {
      const inp = [...$(`#${id}`).querySelectorAll('input')].find((x) => x.value === String(v));
      if (inp) inp.checked = true;
    }
    showSize(state.textScale);
  }
  const batch = { items: [], at: -1, by: '' };
  const EMPTY_D = { credit: '', lens: '', focal: '', aperture: '', shutter: '', iso: '', ev: '', date: '', location: '', resolution: '', style: '' };
  const isPhoto = (f) => f.type.startsWith('image/') || /\.hei[cf]$/i.test(f.name);
  const isHeic = (f) => /hei[cf]/i.test(f.type) || /\.hei[cf]$/i.test(f.name);
  const thumbOf = (src) => scaleDown(src, 160).toDataURL('image/jpeg', 0.8);

  function decodeItem(it) {
    if (it.full) return Promise.resolve(true);
    if (!it.file) return Promise.resolve(false);
    return (it.loading ||= (async () => {
      let ex = {}, buf = null;
      try { buf = await it.file.arrayBuffer(); ex = readExif(buf); } catch { ex = {}; }
      const url = URL.createObjectURL(it.file);
      const img = new Image();
      img.src = url;
      try { await img.decode(); } catch { URL.revokeObjectURL(url); return false; }
      it.url = url;
      it.full = img;
      it.prev = scaleDown(img, 2400);
      it.hdr = await loadGain(buf, ex, img);
      if (!it.d) {
        const data = fromExif(ex, img);
        if (buf) data.style = styleName(new Uint8Array(buf), ex);
        it.d = { ...EMPTY_D, ...data, by: batch.by };
        it.found = new Set(Object.keys(data).filter((k) => (data[k] || '').trim()));
        if (it.found.has('date')) it.found.add('time');
        it.gps = ex.gps || null;
        it.thumb = thumbOf(img);
      }
      return true;
    })().finally(() => { it.loading = null; }));
  }
  // Let go of decoded photos away from the one on screen
  function evict() {
    batch.items.forEach((it, i) => {
      if (!it.file || !it.full || Math.abs(i - batch.at) <= 1) return;
      it.full = it.prev = it.hdr = null;
      if (it.url) { URL.revokeObjectURL(it.url); it.url = null; }
    });
  }

  async function show(i, dir = 0) {
    const it = batch.items[i];
    if (!it) return;
    resetZoom();
    batch.at = i;
    syncStrip();
    if (!it.full && !(await decodeItem(it))) return;
    if (batch.at !== i) return;   // moved on while it was opening
    if (!it.design) seed(it);
    Object.assign(state, it.design, { full: it.full, prev: it.prev, hdr: it.hdr, gps: it.gps, name: it.name, found: it.found });
    state.show = { ...it.show };
    autoOff.clear(); it.autoOff.forEach((k) => autoOff.add(k));
    it.d.by = batch.by;
    state.d = it.d;
    applyFound();
    syncControls();
    fillInputs();
    gpsBtn.hidden = !it.gps;
    await fontsReady;
    app.classList.add('is-ready');
    app.classList.toggle('is-batch', batch.items.length > 1);
    preview.hidden = false;
    saveBtn.disabled = false;
    changed();
    if (dir) slideIn(dir);
    const found = [it.d.credit, it.d.focal, it.d.aperture, it.d.shutter, it.d.iso].some((v) => (v || '').trim());
    setStatus(found || !it.file ? '' : 'This photo has no camera details saved in it. You can type them in under Details.');
    evict();
    // Open the neighbours ahead of a swipe
    [i + 1, i - 1].forEach((n) => { const x = batch.items[n]; if (x && !x.full) decodeItem(x).then(syncStrip); });
  }

  async function addFiles(list, replace) {
    const files = [...(list || [])].filter(isPhoto);
    if (!files.length) { if (list && list.length) setStatus('That file isn’t a photo.', true); return; }
    if (replace) {
      batch.items.forEach((it) => it.url && URL.revokeObjectURL(it.url));
      batch.items = [];
    }
    const start = batch.items.length;
    const fresh = files.map((f) => seed({ file: f, name: f.name.replace(/\.[^.]+$/, '') || 'photo', heic: isHeic(f) }));
    batch.items.push(...fresh);
    syncStrip();
    setStatus(files.length > 1 ? `Reading ${files.length} photos…` : 'Reading your photo…');
    // Read each in turn: the first that opens goes on screen straight away,
    // the rest fill in their thumbnails and details behind it
    let shown = false, failed = [];
    for (const it of fresh) {
      const ok = await decodeItem(it);
      if (!ok) { failed.push(it); continue; }
      if (!shown) { shown = true; await show(batch.items.indexOf(it)); }
      else { syncStrip(); evict(); }
    }
    if (failed.length) {
      const cur = batch.items[batch.at];
      batch.items = batch.items.filter((it) => !failed.includes(it));
      batch.at = Math.max(0, batch.items.indexOf(cur));
      app.classList.toggle('is-batch', batch.items.length > 1);
      syncStrip();
      const heic = failed.some((it) => it.heic);
      const what = failed.length === 1 ? 'That photo' : `${failed.length} photos`;
      setStatus(heic
        ? `${what} couldn’t be opened: this browser can’t read HEIF. Open this page in Safari on your iPhone or Mac, or export as JPEG.`
        : `${what} couldn’t be opened.`, true);
    } else if (shown && files.length > 1 && start === 0) {
      setStatus(`${batch.items.length} photos. Swipe or use the arrows to move between them.`);
    }
  }

  /* ---- Moving between photos ---- */
  const strip = $('#strip');
  // Press-and-hold or right-click on a thumbnail shouldn't offer to save it
  strip.addEventListener('contextmenu', (e) => e.preventDefault());
  function syncStrip() {
    strip.replaceChildren();
    batch.items.forEach((it, i) => {
      const cell = document.createElement('div');
      cell.className = 'strip__cell';
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'strip__item';
      b.setAttribute('aria-label', `Photo ${i + 1} of ${batch.items.length}`);
      if (it.thumb) { const im = document.createElement('img'); im.src = it.thumb; im.alt = ''; im.draggable = false; b.append(im); }
      b.addEventListener('click', () => go(i));
      cell.append(b);
      // The photo on screen can be taken out of the set
      if (i === batch.at) {
        cell.setAttribute('aria-current', 'true');
        const x = document.createElement('button');
        x.type = 'button';
        x.className = 'strip__remove';
        x.setAttribute('aria-label', `Remove photo ${i + 1}`);
        x.innerHTML = '<svg viewBox="0 0 10 10" width="8" height="8" aria-hidden="true"><path d="M2 2l6 6M8 2 2 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
        x.addEventListener('click', () => removeAt(i));
        cell.append(x);
      }
      strip.append(cell);
    });
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'strip__add';
    add.setAttribute('aria-label', 'Add more photos');
    add.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
    add.addEventListener('click', () => pick(false));
    strip.append(add);
    const cur = strip.children[batch.at];
    if (cur) cur.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    $('#prevPhoto').disabled = batch.at <= 0;
    $('#nextPhoto').disabled = batch.at >= batch.items.length - 1;
    if (!saving && !ready && !readyAll) saveBtn.textContent = saveLabel();
    $('#applyAll').hidden = batch.items.length < 2;
  }
  function removeAt(i) {
    const it = batch.items[i];
    if (!it) return;
    if (it.url) URL.revokeObjectURL(it.url);
    batch.items.splice(i, 1);
    if (!batch.items.length) {
      // Nothing left: back to the welcome screen
      batch.at = -1;
      Object.assign(state, { full: null, prev: null, hdr: null, gps: null, found: null });
      hideHdr();
      preview.hidden = true;
      saveBtn.disabled = true;
      app.classList.remove('is-ready', 'is-batch');
      syncStrip();
      setStatus('');
      cycleHero();
      return;
    }
    // Show the next photo, or the one before if it was the last
    batch.at = -1;
    show(Math.min(i, batch.items.length - 1));
  }
  function go(i) {
    if (i < 0 || i >= batch.items.length || i === batch.at) return;
    resetZoom();
    const dir = i > batch.at ? 1 : -1;
    // If the photo can't open, bring the current card back rather than leave a gap
    slideOut(dir).then(() => show(i, dir)).finally(() => { if (preview.style.opacity === '0') preview.style.opacity = ''; });
  }
  const moving = () => [preview, previewHdr];
  function slideOut(dir) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return Promise.resolve();
    const a = moving().map((el) => el.animate([{ transform: el.style.transform || 'none', opacity: 1 }, { transform: `translateX(${-dir * 60}px)`, opacity: 0 }], { duration: 140, easing: 'ease-in', fill: 'forwards' }));
    return a[0].finished.then(() => { moving().forEach((el) => { el.style.transform = ''; }); a.forEach((x) => x.cancel()); preview.style.opacity = '0'; });
  }
  function slideIn(dir) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      preview.style.opacity = '';
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      preview.animate([{ transform: `translateX(${dir * 60}px)`, opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 260, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
    }));
  }
  $('#applyAll').addEventListener('click', () => {
    remember();
    const d = designOf();
    batch.items.forEach((it) => { it.design = { ...d }; });
    setStatus(`This design is now on all ${batch.items.length} photos. Details stay as they were.`);
  });
  $('#prevPhoto').addEventListener('click', () => go(batch.at - 1));
  $('#nextPhoto').addEventListener('click', () => go(batch.at + 1));
  document.addEventListener('keydown', (e) => {
    if (!app.classList.contains('is-batch') || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); go(batch.at - 1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); go(batch.at + 1); }
  });
  /* ---- Touch: swipe between photos, pinch to zoom in on the card ----
     Two fingers zoom (up to 5×) around the point between them; one finger
     pans while zoomed in, or swipes to the next photo when not. Double-tap
     zooms in on that spot, or back out. On a computer, a trackpad pinch
     (or Ctrl + scroll) and double-click do the same. */
  const ZMAX = 5;
  const zoom = { z: 1, x: 0, y: 0 };
  const pts = new Map();
  let drag = null, pinch = null, pan = null, lastTap = null, gBase = null;
  const live = () => app.classList.contains('is-ready') && !preview.hidden;
  // Once a zoom settles, redraw the card sharper for it (and lean again at 1×)
  let drawnZ = 1, sharpTimer = 0;
  function zoomedDraw() { drawnZ = Math.min(3, Math.max(1, Math.ceil(zoom.z * 2) / 2)); return drawnZ; }
  function sharpen() {
    clearTimeout(sharpTimer);
    sharpTimer = setTimeout(() => {
      const want = Math.min(3, Math.max(1, Math.ceil(zoom.z * 2) / 2));
      if (want > drawnZ || (want === 1 && drawnZ > 1)) draw({ thumbsToo: false });
    }, 260);
  }
  function applyZoom(animate) {
    const t = zoom.z > 1 || zoom.x || zoom.y ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.z})` : '';
    moving().forEach((el) => {
      if (animate) el.animate([{ transform: el.style.transform || 'none' }, { transform: t || 'none' }], { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
      el.style.transform = t;
    });
    stage.classList.toggle('is-zoomed', zoom.z > 1);
    sharpen();
  }
  // Keep the card covering at least its own spot, so you can't lose it off-screen
  function clampZoom() {
    const mx = (zoom.z - 1) * preview.offsetWidth / 2, my = (zoom.z - 1) * preview.offsetHeight / 2;
    zoom.x = Math.max(-mx, Math.min(mx, zoom.x));
    zoom.y = Math.max(-my, Math.min(my, zoom.y));
  }
  function resetZoom(animate) {
    pinch = pan = gBase = null;
    if (zoom.z === 1 && !zoom.x && !zoom.y) return;
    Object.assign(zoom, { z: 1, x: 0, y: 0 });
    applyZoom(animate);
  }
  // The card's centre on screen, before any zoom
  function centre() {
    const r = stage.getBoundingClientRect();
    return [r.left + preview.offsetLeft + preview.offsetWidth / 2, r.top + preview.offsetTop + preview.offsetHeight / 2];
  }
  // Zoom to z so the spot of the card that was under (ax, ay) at `base` sits under (bx, by)
  function zoomTo(z, ax, ay, bx = ax, by = ay, base = zoom) {
    const [cx, cy] = centre();
    const qx = (ax - cx - base.x) / base.z, qy = (ay - cy - base.y) / base.z;
    zoom.z = Math.min(ZMAX, Math.max(1, z));
    zoom.x = bx - cx - zoom.z * qx;
    zoom.y = by - cy - zoom.z * qy;
    clampZoom();
  }
  const onCard = (x, y) => { const r = preview.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };

  stage.addEventListener('pointerdown', (e) => {
    if (!live() || e.button > 0 || e.target.closest('button, .strip')) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
    try { stage.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    if (pts.size === 2) {
      // A second finger turns a swipe or pan into a pinch
      if (drag) { drag = null; applyZoom(); }
      pan = null; lastTap = null;
      const [a, b] = [...pts.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, base: { ...zoom } };
      return;
    }
    if (pts.size > 2) return;
    if (zoom.z > 1) pan = { id: e.pointerId, x: e.clientX, y: e.clientY, base: { ...zoom }, moved: false };
    else if (app.classList.contains('is-batch')) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), dx: 0, on: false };
  });
  stage.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    p.x = e.clientX; p.y = e.clientY;
    if (pinch && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      zoomTo(pinch.base.z * d / pinch.d, pinch.mx, pinch.my, (a.x + b.x) / 2, (a.y + b.y) / 2, pinch.base);
      applyZoom();
      return;
    }
    if (pan && e.pointerId === pan.id) {
      const dx = e.clientX - pan.x, dy = e.clientY - pan.y;
      if (Math.hypot(dx, dy) > 4) pan.moved = true;
      zoom.x = pan.base.x + dx; zoom.y = pan.base.y + dy;
      clampZoom(); applyZoom();
      return;
    }
    if (!drag || e.pointerId !== drag.id) return;
    // Swipe: the card follows your finger, and a long or quick enough swipe turns the page
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.on) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy)) { if (Math.abs(dy) > 12) drag = null; return; }
      drag.on = true;
    }
    // Resist at the ends
    const edge = (dx > 0 && batch.at === 0) || (dx < 0 && batch.at === batch.items.length - 1);
    drag.dx = edge ? dx * 0.25 : dx;
    moving().forEach((el) => { el.style.transform = `translateX(${drag.dx}px)`; });
  });
  const endPointer = (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    pts.delete(e.pointerId);
    if (pinch) {
      if (pts.size < 2) {
        pinch = null;
        if (zoom.z < 1.05) resetZoom(true);
        else if (pts.size === 1) {
          // Lifting one finger carries on as a pan with the other
          const [[id, q]] = [...pts];
          pan = { id, x: q.x, y: q.y, base: { ...zoom }, moved: true };
        }
      }
      return;
    }
    if (pan && e.pointerId === pan.id) {
      const moved = pan.moved;
      pan = null;
      if (moved) { lastTap = null; return; }
    }
    if (drag && e.pointerId === drag.id) {
      const { dx, on, t } = drag;
      drag = null;
      if (on) {
        lastTap = null;
        const fast = Math.abs(dx) / (performance.now() - t) > 0.5;
        const dir = dx < 0 ? 1 : -1;
        const to = batch.at + dir;
        if ((Math.abs(dx) > 70 || (fast && Math.abs(dx) > 24)) && to >= 0 && to < batch.items.length) go(to);
        else moving().forEach((el) => {
          el.animate([{ transform: el.style.transform }, { transform: 'none' }], { duration: 200, easing: 'ease-out' });
          el.style.transform = '';
        });
        return;
      }
    }
    // A tap: two in quick succession zoom in on that spot, or back out
    if (e.type !== 'pointerup' || Math.hypot(e.clientX - p.x0, e.clientY - p.y0) > 10) return;
    const now = performance.now();
    if (lastTap && now - lastTap.t < 320 && Math.hypot(e.clientX - lastTap.x, e.clientY - lastTap.y) < 30) {
      lastTap = null;
      if (zoom.z > 1) resetZoom(true);
      else if (onCard(e.clientX, e.clientY)) { zoomTo(2.5, e.clientX, e.clientY); applyZoom(true); }
    } else lastTap = { t: now, x: e.clientX, y: e.clientY };
  };
  stage.addEventListener('pointerup', endPointer);
  stage.addEventListener('pointercancel', endPointer);
  // Trackpad pinch arrives as Ctrl + scroll (Chrome, Firefox); scrolling pans when zoomed in
  stage.addEventListener('wheel', (e) => {
    if (!live()) return;
    if (e.ctrlKey) { e.preventDefault(); zoomTo(zoom.z * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY); applyZoom(); }
    else if (zoom.z > 1) { e.preventDefault(); zoom.x -= e.deltaX; zoom.y -= e.deltaY; clampZoom(); applyZoom(); }
  }, { passive: false });
  // Safari reports pinches as gestures. On iPhone the fingers are already
  // handled above, so only the Mac trackpad (no fingers down) uses these;
  // either way the page itself never zooms instead of the card.
  stage.addEventListener('gesturestart', (e) => { e.preventDefault(); if (live() && !pts.size) gBase = { ...zoom, ax: e.clientX, ay: e.clientY }; });
  stage.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    if (!gBase || pts.size) return;
    zoomTo(gBase.z * e.scale, gBase.ax, gBase.ay, gBase.ax, gBase.ay, gBase);
    applyZoom();
  });
  stage.addEventListener('gestureend', (e) => { e.preventDefault(); if (gBase && zoom.z < 1.05) resetZoom(true); gBase = null; });

  // The photo's HDR gain map, laid out upright and ready to draw, or null
  async function loadGain(buf, ex, img) {
    if (!buf || !window.FineHDR) return null;
    const g = FineHDR.extract(new Uint8Array(buf), ex.maker);
    if (!g) return null;
    const url = URL.createObjectURL(new Blob([g.image], { type: g.type }));
    try {
      const im = new Image();
      im.src = url;
      await im.decode();
      // JPEG gain maps carry no orientation of their own: turn them like the photo
      const o = g.type === 'image/jpeg' ? ex.orientation : 1;
      const swap = o >= 5 && o <= 8;
      const w = im.naturalWidth, h = im.naturalHeight;
      const c = document.createElement('canvas');
      c.width = swap ? h : w; c.height = swap ? w : h;
      const x = c.getContext('2d', { willReadFrequently: !!g.lut });
      const T = { 2: [-1, 0, 0, 1, w, 0], 3: [-1, 0, 0, -1, w, h], 4: [1, 0, 0, -1, 0, h], 5: [0, 1, 1, 0, 0, 0],
                  6: [0, 1, -1, 0, h, 0], 7: [0, -1, -1, 0, h, w], 8: [0, -1, 1, 0, 0, w] }[o];
      if (T) x.setTransform(...T);
      x.drawImage(im, 0, 0);
      x.setTransform(1, 0, 0, 1, 0, 0);
      if (g.lut) {
        const d = x.getImageData(0, 0, c.width, c.height);
        for (let i = 0; i < d.data.length; i += 4) { const v = g.lut[d.data[i]]; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; }
        x.putImageData(d, 0, 0);
      }
      // A gain map that doesn't match the photo's shape would light the wrong places
      const { w: pw, h: ph } = dims(img);
      if (Math.abs(c.width / c.height - pw / ph) > 0.02) return null;
      return { img: c, meta: g.meta, neutral: FineHDR.neutral(g.meta), scale: Math.min(1, Math.max(0.25, c.width / pw)) };
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  let pickReplaces = true;
  function pick(replace) { pickReplaces = replace; fileInput.click(); }
  fileInput.addEventListener('change', () => { addFiles(fileInput.files, pickReplaces); fileInput.value = ''; });
  document.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => pick(true)));

  let dragDepth = 0;
  document.addEventListener('dragenter', (e) => {
    if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
    e.preventDefault(); dragDepth++; app.classList.add('is-dragging');
  });
  document.addEventListener('dragover', (e) => { if (dragDepth) e.preventDefault(); });
  document.addEventListener('dragleave', () => { if (dragDepth && --dragDepth === 0) app.classList.remove('is-dragging'); });
  document.addEventListener('drop', (e) => {
    if (!dragDepth) return;
    e.preventDefault(); dragDepth = 0; app.classList.remove('is-dragging');
    // Dropped photos join the ones already open
    addFiles(e.dataTransfer.files, !app.classList.contains('is-ready'));
  });

  /* ---- Sample photo, so the styles can be tried without one ---- */
  // A dusk over a mountain lake, painted in layers the way a camera sees one:
  // a soft sky with lit clouds, ridges fading into haze, a blurred and
  // rippled reflection, glitter under the sun, then vignette and grain.
  // Made once and reused. Stands in if the sample photo can't load.
  let paintedCache = null;
  function paintedSample() {
    if (paintedCache) return paintedCache;
    const W = 1600, H = 1200, HZ = 770;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const x = c.getContext('2d');
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const radial = (cx, cy, r, stops) => {
      const g = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      stops.forEach(([o, col]) => g.addColorStop(o, col));
      x.fillStyle = g; x.fillRect(cx - r, cy - r, r * 2, r * 2);
    };

    // Sky
    const sky = x.createLinearGradient(0, 0, 0, HZ);
    sky.addColorStop(0, '#121838'); sky.addColorStop(0.3, '#2E2F5C'); sky.addColorStop(0.55, '#6E4D7E');
    sky.addColorStop(0.78, '#D17B6C'); sky.addColorStop(0.93, '#F7AE7A'); sky.addColorStop(1, '#FFD19A');
    x.fillStyle = sky; x.fillRect(0, 0, W, HZ);
    const sx = 1030, sy = HZ - 118;
    radial(sx, sy, 900, [[0, 'rgba(255,196,130,0.42)'], [0.45, 'rgba(255,160,120,0.12)'], [1, 'rgba(255,160,120,0)']]);

    // Clouds: long thin streaks, lit warm from below near the horizon
    for (let i = 0; i < 22; i++) {
      const cy = 70 + Math.pow(rnd(), 0.8) * 520, cx = rnd() * W * 1.2 - W * 0.1;
      const len = 260 + rnd() * 700, th = 8 + rnd() * 26;
      const warm = Math.min(1, Math.max(0, (cy - 140) / 460));
      const col = `${Math.round(120 + 135 * warm)},${Math.round(96 + 70 * warm)},${Math.round(150 - 20 * warm)}`;
      x.save();
      x.translate(cx, cy); x.rotate((rnd() - 0.5) * 0.06); x.scale(len / th, 1);
      radial(0, 0, th, [[0, `rgba(${col},${0.22 + 0.3 * warm})`], [0.6, `rgba(${col},${0.08 + 0.1 * warm})`], [1, `rgba(${col},0)`]]);
      x.restore();
    }

    // The sun, half behind the far ridge
    radial(sx, sy, 260, [[0, 'rgba(255,236,190,0.95)'], [0.25, 'rgba(255,214,160,0.55)'], [1, 'rgba(255,190,140,0)']]);
    radial(sx, sy, 52, [[0, '#FFFBEF'], [0.7, '#FFF0CC'], [0.86, 'rgba(255,232,185,0.6)'], [1, 'rgba(255,225,170,0)']]);

    // Ridges, far to near: each darker and less hazy, with mist at its foot
    const ridges = [
      { base: HZ - 40, amp: 150, col: [150, 102, 136], f: 1 },
      { base: HZ - 18, amp: 120, col: [112, 76, 118], f: 1.4 },
      { base: HZ - 4, amp: 96, col: [76, 52, 96], f: 1.9 },
      { base: HZ + 2, amp: 70, col: [44, 31, 66], f: 2.6 },
    ];
    for (const r of ridges) {
      const ph = [rnd() * 9, rnd() * 9, rnd() * 9, rnd() * 9];
      x.beginPath(); x.moveTo(0, HZ + 4);
      for (let px = 0; px <= W; px += 3) {
        const u = px / W * r.f;
        const n = 0.55 * Math.sin(u * 3.1 + ph[0]) + 0.28 * Math.sin(u * 7.3 + ph[1]) + 0.12 * Math.sin(u * 17 + ph[2]) + 0.05 * Math.sin(u * 41 + ph[3]);
        x.lineTo(px, r.base - r.amp * (0.55 + 0.45 * n));
      }
      x.lineTo(W, HZ + 4); x.closePath();
      const g = x.createLinearGradient(0, r.base - r.amp, 0, HZ);
      g.addColorStop(0, `rgb(${r.col.join(',')})`);
      g.addColorStop(1, `rgb(${r.col.map((v, k) => Math.round(v * 0.72 + [255, 170, 140][k] * 0.28)).join(',')})`);
      x.fillStyle = g; x.fill();
      const mist = x.createLinearGradient(0, r.base - r.amp * 0.5, 0, r.base + 6);
      mist.addColorStop(0, 'rgba(255,190,150,0)'); mist.addColorStop(1, 'rgba(255,190,150,0.16)');
      x.fillStyle = mist; x.fillRect(0, r.base - r.amp * 0.5, W, r.amp * 0.5 + 6);
    }

    // Water: the scene above, flipped, softened and rippled
    const depth = H - HZ;
    const refl = document.createElement('canvas');
    refl.width = W; refl.height = depth;
    const rc = refl.getContext('2d');
    rc.translate(0, depth); rc.scale(1, -1);
    rc.drawImage(c, 0, HZ - depth, W, depth, 0, 0, W, depth);
    // Soften it with a box blur (shifted copies averaged), mostly vertical as on water
    const boxBlur = (cv, dx, dy, n) => {
      const out = document.createElement('canvas');
      out.width = cv.width; out.height = cv.height;
      const o = out.getContext('2d');
      o.drawImage(cv, 0, 0);   // a full copy underneath keeps the edges solid
      for (let k = 0; k < n; k++) {
        o.globalAlpha = 1 / (k + 2);
        o.drawImage(cv, (k - (n - 1) / 2) * dx, (k - (n - 1) / 2) * dy);
      }
      return out;
    };
    const soft = boxBlur(boxBlur(refl, 0, 3, 9), 3, 0, 5);
    x.fillStyle = '#5C4366'; x.fillRect(0, HZ, W, depth);
    for (let y = 0; y < depth; y += 2) {
      const t = y / depth;
      // Gentle waves: small near the shore, larger towards the viewer
      const off = (Math.sin(y * 0.21) * 0.6 + Math.sin(y * 0.057 + 1.3) * 0.4) * (1.5 + t * 9);
      x.drawImage(soft, 0, y, W, 2, off - 24, HZ + y, W + 48, 2);
    }
    const shade = x.createLinearGradient(0, HZ, 0, H);
    shade.addColorStop(0, 'rgba(14,10,30,0.18)'); shade.addColorStop(1, 'rgba(8,6,20,0.62)');
    x.fillStyle = shade; x.fillRect(0, HZ, W, depth);
    // Glitter under the sun: short broken dashes that spread with distance
    for (let y = HZ + 6; y < H; y += 3 + Math.floor(rnd() * 4)) {
      const t = (y - HZ) / depth;
      const spread = 30 + t * 220;
      for (let k = 0; k < 2 + t * 4; k++) {
        const dx = (rnd() + rnd() + rnd() - 1.5) * spread;
        const w = (6 + rnd() * 30) * (1 - Math.abs(dx) / (spread * 1.6));
        if (w <= 1) continue;
        x.fillStyle = `rgba(255,${Math.round(215 + 30 * rnd())},${Math.round(160 + 40 * rnd())},${(0.55 - t * 0.35) * (1 - Math.abs(dx) / (spread * 1.5))})`;
        x.fillRect(sx + dx - w / 2, y, w, 1 + t * 1.5);
      }
    }
    // A dark line where the shore meets the water
    const shore = x.createLinearGradient(0, HZ - 2, 0, HZ + 8);
    shore.addColorStop(0, 'rgba(20,14,34,0)'); shore.addColorStop(0.45, 'rgba(20,14,34,0.32)'); shore.addColorStop(1, 'rgba(20,14,34,0)');
    x.fillStyle = shore; x.fillRect(0, HZ - 2, W, 10);

    // Lens: vignette and fine grain
    const v = x.createRadialGradient(W * 0.55, H * 0.5, H * 0.35, W * 0.55, H * 0.5, H * 1.05);
    v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.38)');
    x.fillStyle = v; x.fillRect(0, 0, W, H);
    const img = x.getImageData(0, 0, W, H), d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() - 0.5) * 10;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    x.putImageData(img, 0, 0);
    return (paintedCache = c);
  }

  // Three sample photos, each with its own details, look and switches.
  // The files on the site carry no metadata (no location); their details
  // were read from the originals and are listed here.
  const SAMPLES = [
    {
      name: 'sunset', src: 'sample.jpg',
      d: { credit: 'Shot on iPhone 14 Plus', lens: 'Main Camera — 26 mm ƒ1.5', focal: '26 mm', aperture: 'ƒ1.5',
        shutter: '1/69 s', iso: '125', ev: '0 ev', date: '2022-12-07T19:19', resolution: '9 MP • 4032 × 2268' },
      design: { style: 'centered', look: 'light', shape: 0, ratio: 0 },
      show: {},
    },
    {
      name: 'batu-caves', src: 'sample-monkeys.jpg',
      d: { credit: 'Shot on iPhone 16', lens: 'Main Camera — 26 mm ƒ1.6', focal: '79 mm', aperture: 'ƒ1.6',
        shutter: '1/33 s', iso: '100', ev: '0 ev', date: '2025-02-06T10:36', resolution: '12 MP • 3024 × 4032',
        style: 'Standard', location: 'Batu Caves, Selangor, Malaysia' },
      design: { style: 'centered', look: 'blur', shape: 1, ratio: 0 },
      show: { lens: true, resolution: false, style: true, location: true },
    },
    {
      name: 'cat', src: 'sample-cat.jpg',
      d: { credit: 'Shot on iPhone 18 Pro', lens: 'Main Camera — 24 mm ƒ1.48', focal: '84 mm', aperture: 'ƒ1.8',
        shutter: '1/60 s', iso: '250', ev: '0 ev', date: '2026-12-18T10:01', resolution: '12 MP • 4032 × 3024' },
      design: { style: 'split', look: 'dark', shape: 0, ratio: 0 },
      show: { lens: true, date: true, time: true, resolution: false },
    },
  ];
  // Load each photo; if one can't load, the painted sunset stands in
  // The sample photos are only needed once someone asks for them, so they
  // load on demand (a press on a sample button starts them early)
  let sampleReady = null;
  const loadSamples = () => (sampleReady ||= Promise.all(SAMPLES.map((smp) => {
    const im = new Image();
    im.src = smp.src;
    return im.decode().then(() => (smp.img = im), () => (smp.img = paintedSample()));
  })).then(() => (samplesIn = true)));
  let samplesIn = false;
  const sampleImage = (i = 0) => SAMPLES[i].img || paintedSample();
  // "Try a sample" opens all three as a batch, each in its own look
  async function openSamples(at = 0) {
    if (!samplesIn) setStatus('Loading the sample photos…');
    await loadSamples();
    setStatus('');
    batch.items.forEach((it) => it.url && URL.revokeObjectURL(it.url));
    const base = designOf();
    batch.items = SAMPLES.map((smp, i) => {
      const img = sampleImage(i);
      const d = { ...EMPTY_D, ...smp.d, by: batch.by };
      const found = new Set([...Object.keys(smp.d).filter((k) => k !== 'location'), 'time']);
      return {
        name: smp.name, full: img, prev: img, hdr: null, d, found, gps: null, thumb: thumbOf(img),
        design: { ...base, ...smp.design }, show: { ...state.show, ...smp.show }, autoOff: new Set(),
      };
    });
    batch.at = at;
    await show(at);
  }
  $('#sample').addEventListener('click', () => openSamples(0));

  // The welcome screen cycles through the three sample cards, so the styles
  // and details show themselves. Tapping one opens the samples at that card.
  let heroAt = 0, heroTimer = 0;
  // Finished cards made with Spot On, shown as they were saved. Only the card
  // on show and the next one are fetched, so a quick visit stays light.
  // radius: a rounded card's corner radius as a share of its width. JPEG
  // can't keep the transparent corners, so they're cut again when drawn.
  const ROADSHOW = [0, 0.044, 0, 0, 0, 0, 0].map((radius, i) => ({ src: `roadshow/card-${i + 1}.jpg`, radius }));
  function loadCard(i) {
    const r = ROADSHOW[i];
    return (r.ready ||= new Promise((res) => {
      const im = new Image();
      im.decoding = 'async';
      im.onload = () => { r.img = im; res(true); };
      im.onerror = () => res(false);
      im.src = r.src;
    }));
  }
  const TILTS = [-2.5, 2, -1.5, 2.5, -2, 1.5, -3];
  let useCards = true;   // false once the first card fails: then the live samples show
  function drawHero() {
    const c = $('#hero');
    const card = useCards && ROADSHOW[heroAt];
    if (card && card.img) {
      const im = card.img;
      const k = Math.min(1, 1400 / Math.max(im.naturalWidth, im.naturalHeight));
      c.width = Math.round(im.naturalWidth * k); c.height = Math.round(im.naturalHeight * k);
      const x = ctx2d(c); x.imageSmoothingQuality = 'high';
      x.clearRect(0, 0, c.width, c.height);
      if (card.radius) { x.save(); rr(x, 0, 0, c.width, c.height, card.radius * c.width); x.clip(); }
      x.drawImage(im, 0, 0, c.width, c.height);
      if (card.radius) x.restore();
    } else {
      const smp = SAMPLES[heroAt % SAMPLES.length];
      const keep = { d: state.d, show: state.show, ...designOf() };
      Object.assign(state, smp.design, { d: { ...EMPTY_D, ...smp.d, by: '' }, show: { ...state.show, ...smp.show } });
      try { renderTo(c, sampleImage(heroAt % SAMPLES.length), { maxLong: 1400, style: smp.design.style }); } finally { Object.assign(state, keep); }
    }
    // Cards lean different ways, like prints dropped on a table
    $('#heroBtn').style.setProperty('--tilt', `${TILTS[heroAt % TILTS.length]}deg`);
    // Size each card by area, not height, so a portrait card isn't dwarfed by
    // the landscape ones: tall cards fill the box, wide ones sit a little lower
    c.style.height = `${Math.min(1, Math.sqrt(0.78 / (c.width / c.height))) * 100}%`;
  }
  // The next card to show, fetched while the current one is on screen
  const nextAt = () => (heroAt + 1) % (useCards ? ROADSHOW.length : SAMPLES.length);
  const prepNext = () => (useCards ? loadCard(nextAt()) : loadSamples());
  function cycleHero() {
    clearTimeout(heroTimer);
    if (app.classList.contains('is-ready') || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const coming = prepNext();
    heroTimer = setTimeout(async () => {
      if (document.hidden || app.classList.contains('is-ready')) return cycleHero();
      await coming;   // on a slow connection, wait for the next card rather than skip it
      if (app.classList.contains('is-ready')) return;
      const btn = $('#heroBtn');
      btn.classList.add('is-swapping');
      setTimeout(() => {
        heroAt = nextAt();
        // a card that failed to load is skipped
        while (useCards && !ROADSHOW[heroAt].img && ROADSHOW.some((r) => r.img)) heroAt = nextAt();
        drawHero();
        btn.classList.remove('is-swapping');
        cycleHero();
      }, 450);
    }, 3200);
  }
  $('#heroBtn').addEventListener('click', () => {
    clearTimeout(heroTimer);
    // The finished cards aren't editable photos, so they open the samples
    openSamples(useCards ? 0 : heroAt);
  });

  /* ---- Saving ---- */
  const coarse = matchMedia('(pointer: coarse)').matches;
  let ready = null;
  // One button: "Save" for a single photo, "Save all" for a batch
  const saveLabel = () => (batch.items.length > 1 ? 'Save all' : 'Save');
  let saving = false;

  function download(file) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function deliver(file) {
    if (coarse && navigator.canShare && navigator.canShare({ files: [file] })) await navigator.share({ files: [file] });
    else download(file);
  }
  function resetSave() { ready = null; readyAll = null; saving = false; saveBtn.textContent = saveLabel(); saveBtn.disabled = !state.full; }

  // Renders the photo on screen as a full-size card file
  async function makeCard() {
    // Rounded cards are saved as PNG so the corners stay see-through
    const png = state.shape > 0;
    const opts = { maxLong: png ? 5000 : 6000, maxArea: png ? 12e6 : 16e6, native: true };
    const c = renderTo(document.createElement('canvas'), state.full, opts);
    const type = png ? 'image/png' : 'image/jpeg';
    let blob = await toBlob(c, type, 0.92);
    if (!png && state.hdr && state.keepHdr) {
      // HDR: the card's own gain map, same layout, joined to the card as one JPEG
      try {
        const g = renderTo(document.createElement('canvas'), state.full, { ...opts, gain: state.hdr });
        const gb = await toBlob(g, 'image/jpeg', 0.9);
        const out = FineHDR.assemble(new Uint8Array(await blob.arrayBuffer()), new Uint8Array(await gb.arrayBuffer()), state.hdr.meta);
        blob = new Blob([out], { type });
      } catch { /* keep the standard card */ }
    }
    return new File([blob], `${state.name}-spot-on.${png ? 'png' : 'jpg'}`, { type });
  }

  saveBtn.addEventListener('click', async () => {
    if (!state.full || saving) return;
    if (batch.items.length > 1) return saveAll();
    if (ready) {
      const f = ready; resetSave();
      try { await deliver(f); } catch (e) { if (e.name !== 'AbortError') download(f); }
      return;
    }
    saving = true; saveBtn.disabled = true; saveBtn.textContent = 'Rendering…';
    let file;
    try {
      file = await makeCard();
      saving = false;
    } catch {
      setStatus('Couldn’t make the full-size card on this device.', true);
      resetSave(); return;
    }
    try {
      await deliver(file);
      resetSave();
    } catch (e) {
      if (e.name === 'NotAllowedError') {
        // Rendering took long enough that the browser no longer counts the tap
        ready = file; saveBtn.disabled = false; saveBtn.textContent = 'Tap to save';
      } else {
        if (e.name !== 'AbortError') download(file);
        resetSave();
      }
    }
  });

  /* ---- Save all: every photo in the batch, with the same design ---- */
  let readyAll = null;
  async function deliverAll(files) {
    if (coarse && navigator.canShare && navigator.canShare({ files })) { await navigator.share({ files }); return; }
    // Computers: one download each, a moment apart so the browser keeps them all
    for (const f of files) { download(f); await new Promise((r) => setTimeout(r, 350)); }
  }
  async function saveAll() {
    if (readyAll) {
      const fs = readyAll; resetSave();
      try { await deliverAll(fs); } catch (e) { if (e.name !== 'AbortError') for (const f of fs) download(f); }
      return;
    }
    remember();
    const keep = { ...designOf(), full: state.full, prev: state.prev, hdr: state.hdr, gps: state.gps, name: state.name, found: state.found, d: state.d, show: { ...state.show } };
    const keepOff = new Set(autoOff);
    const files = [];
    saving = true; saveBtn.disabled = true;
    try {
      for (let i = 0; i < batch.items.length; i++) {
        saveBtn.textContent = `Rendering ${i + 1} of ${batch.items.length}…`;
        const it = batch.items[i];
        if (!(await decodeItem(it))) continue;
        // Each photo with its own design and details; rows its metadata lacks stay off
        if (!it.design) seed(it);
        Object.assign(state, it.design, { full: it.full, hdr: it.hdr, name: it.name, found: it.found, d: it.d, show: { ...it.show } });
        autoOff.clear(); it.autoOff.forEach((k) => autoOff.add(k));
        applyFound();
        files.push(await makeCard());
        if (Math.abs(i - batch.at) > 1 && it.file) { it.full = it.prev = it.hdr = null; if (it.url) { URL.revokeObjectURL(it.url); it.url = null; } }
      }
    } catch {
      setStatus('Couldn’t make all the cards on this device. Try saving them one at a time.', true);
    } finally {
      Object.assign(state, keep);
      autoOff.clear(); keepOff.forEach((k) => autoOff.add(k));
      saving = false;
    }
    if (!files.length) { resetSave(); return; }
    try {
      await deliverAll(files);
      resetSave();
    } catch (e) {
      if (e.name === 'NotAllowedError') {
        // Rendering took long enough that the browser no longer counts the tap
        readyAll = files; saveBtn.disabled = false; saveBtn.textContent = `Tap to save ${files.length}`;
      } else {
        if (e.name !== 'AbortError') for (const f of files) download(f);
        resetSave();
      }
    }
  }

  // Keep the preview sharp when the stage changes size
  let lastW = 0;
  new ResizeObserver(([e]) => {
    const w = Math.round(e.contentRect.width + e.contentRect.height);
    placeHdr();
    if (Math.abs(w - lastW) > 40) { lastW = w; resetZoom(); draw({ thumbsToo: false }); }
  }).observe(stage);

  // Canvas text needs the font loaded first
  const fontsReady = Promise.all(['400 20px "Inter"', '500 20px "Inter"']
    .map((f) => document.fonts.load(f).catch(() => {}))).then(() => document.fonts.ready);
  // Start sample photos early on a press, so they're often in by the click
  ['#sample', '#heroBtn'].forEach((q) => $(q).addEventListener('pointerdown', loadSamples, { once: true }));
  // Show the first finished card as soon as it's in. If it can't load, fall
  // back to drawing the live samples.
  Promise.all([fontsReady, loadCard(0)]).then(async ([, ok]) => {
    if (!ok) { useCards = false; await loadSamples(); }
    drawHero(); draw(); cycleHero();
  });
  setSize(state.textScale);
})();
