/* ============================================================
   FINE PRINT — HDR gain maps

   iPhone HDR photos are a normal photo plus a grey "gain map" that tells HDR
   screens how much brighter each spot may go. This file:
     1. finds the gain map and its numbers in a HEIC or JPEG,
     2. turns a HEIC gain map into a small HEIC the browser can decode,
     3. writes a finished card as an HDR JPEG: ISO 21496-1 (read by Apple
        Photos) plus Ultra HDR tags (read by Android, Chrome, Instagram).

   Pure byte work, no libraries. Works in the browser and in a plain JS engine.
   ============================================================ */
(function (root) {
  'use strict';

  const ISO_URN = 'urn:iso:std:iso:ts:21496:-1';
  const APPLE_AUX = 'urn:com:apple:photo:2020:aux:hdrgainmap';
  const XMP_NS = 'http://ns.adobe.com/xap/1.0/';

  const ascii = (u8, s, e) => { let r = ''; for (let i = s; i < e; i++) r += String.fromCharCode(u8[i]); return r; };
  const startsWith = (u8, at, str) => { for (let i = 0; i < str.length; i++) if (u8[at + i] !== str.charCodeAt(i)) return false; return true; };
  const bytes = (str) => { const u = new Uint8Array(str.length); for (let i = 0; i < str.length; i++) u[i] = str.charCodeAt(i) & 0xFF; return u; };
  const utf8 = (str) => bytes(unescape(encodeURIComponent(str)));
  const concat = (parts) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  };
  const view = (u8) => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);

  /* ------------------------------------------------------------
     ISO 21496-1 gain map numbers (binary form)
     meta = { baseHeadroom, altHeadroom, useBase, backward,
              ch: [{ min, max, gamma, baseOffset, altOffset }] }  (all log2 except gamma)
     ------------------------------------------------------------ */
  function parseIso(u8, p, end) {
    const dv = view(u8);
    if (end - p < 5) return null;           // only the version: the primary image's marker
    const minVersion = dv.getUint16(p); p += 4;
    if (minVersion !== 0) return null;
    const flags = u8[p++];
    const n = flags & 0x80 ? 3 : 1;
    const common = flags & 0x08;
    const need = common ? 12 + n * 20 : 16 + n * 40;
    if (end - p < need) return null;
    const U = () => { const v = dv.getUint32(p); p += 4; return v; };
    const S = () => { const v = dv.getInt32(p); p += 4; return v; };
    const frac = (num, den) => (den ? num / den : 0);
    const meta = { useBase: !!(flags & 0x40), backward: !!(flags & 0x04), ch: [] };
    if (common) {
      const d = U();
      meta.baseHeadroom = frac(U(), d); meta.altHeadroom = frac(U(), d);
      for (let i = 0; i < n; i++) {
        meta.ch.push({ min: frac(S(), d), max: frac(S(), d), gamma: frac(U(), d), baseOffset: frac(S(), d), altOffset: frac(S(), d) });
      }
    } else {
      meta.baseHeadroom = frac(U(), U()); meta.altHeadroom = frac(U(), U());
      for (let i = 0; i < n; i++) {
        meta.ch.push({ min: frac(S(), U()), max: frac(S(), U()), gamma: frac(U(), U()), baseOffset: frac(S(), U()), altOffset: frac(S(), U()) });
      }
    }
    if (meta.ch.some((c) => !(c.gamma > 0) || !(c.max >= c.min))) return null;
    return meta;
  }

  function writeIso(meta) {
    const D = 1000000;
    const n = meta.ch.length === 3 ? 3 : 1;
    const out = new Uint8Array(5 + 16 + n * 40);
    const dv = view(out);
    let p = 4;                               // minimum and writer version: 0
    out[p++] = (n === 3 ? 0x80 : 0) | (meta.useBase ? 0x40 : 0) | (meta.backward ? 0x04 : 0);
    const U = (x) => { dv.setUint32(p, Math.max(0, Math.round(x * D))); dv.setUint32(p + 4, D); p += 8; };
    const S = (x) => { dv.setInt32(p, Math.round(x * D)); dv.setUint32(p + 4, D); p += 8; };
    U(meta.baseHeadroom); U(meta.altHeadroom);
    for (let i = 0; i < n; i++) {
      const c = meta.ch[i];
      S(c.min); S(c.max); U(c.gamma); S(c.baseOffset); S(c.altOffset);
    }
    return out;
  }

  // The gain map value that means "no change": used for the frame and text,
  // so only the photo itself lights up. One 0–255 value per channel.
  function neutral(meta) {
    const ch = meta.ch.length === 3 ? meta.ch : [meta.ch[0], meta.ch[0], meta.ch[0]];
    return ch.map((c) => {
      const span = c.max - c.min;
      const norm = span > 0 ? Math.min(1, Math.max(0, -c.min / span)) : 0;
      return Math.round(Math.pow(norm, c.gamma) * 255);
    });
  }

  /* ------------------------------------------------------------
     Ultra HDR / Adobe gain map tags (XMP), read and write
     ------------------------------------------------------------ */
  function parseHdrgmXmp(xml) {
    if (!/hdr-gain-map/.test(xml)) return null;
    const get = (name) => {
      let m = new RegExp(`hdrgm:${name}="([^"]*)"`).exec(xml);
      if (m) return [parseFloat(m[1])];
      m = new RegExp(`<hdrgm:${name}>([\\s\\S]*?)</hdrgm:${name}>`).exec(xml);
      if (!m) return null;
      const li = m[1].match(/<rdf:li>([^<]*)<\/rdf:li>/g);
      return li ? li.map((s) => parseFloat(s.replace(/<[^>]+>/g, ''))) : [parseFloat(m[1])];
    };
    const max = get('GainMapMax'), hcMax = get('HDRCapacityMax');
    if (!max || !hcMax) return null;
    const min = get('GainMapMin') || [0], gamma = get('Gamma') || [1];
    const os = get('OffsetSDR') || [1 / 64], oh = get('OffsetHDR') || [1 / 64];
    const hcMin = get('HDRCapacityMin') || [0];
    if (/hdrgm:BaseRenditionIsHDR="True"/i.test(xml)) return null;
    const n = Math.max(max.length, min.length, gamma.length) === 3 ? 3 : 1;
    const at = (a, i) => (a.length === 3 ? a[i] : a[0]);
    const ch = [];
    for (let i = 0; i < n; i++) ch.push({ min: at(min, i), max: at(max, i), gamma: at(gamma, i), baseOffset: at(os, i), altOffset: at(oh, i) });
    return { baseHeadroom: Math.max(0, hcMin[0]), altHeadroom: hcMax[0], useBase: true, backward: false, ch };
  }

  function xmpSegment(inner) {
    const xml = `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Fine Print"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">${inner}</rdf:RDF></x:xmpmeta>`;
    return segment(0xE1, concat([bytes(XMP_NS + '\0'), utf8(xml)]));
  }

  function gainXmp(meta) {
    const one = meta.ch.length === 1 || meta.ch.every((c) => JSON.stringify(c) === JSON.stringify(meta.ch[0]));
    const num = (x) => String(+x.toFixed(6));
    const keys = [['GainMapMin', 'min'], ['GainMapMax', 'max'], ['Gamma', 'gamma'], ['OffsetSDR', 'baseOffset'], ['OffsetHDR', 'altOffset']];
    let attrs = '', elems = '';
    for (const [k, f] of keys) {
      if (one) attrs += ` hdrgm:${k}="${num(meta.ch[0][f])}"`;
      else elems += `<hdrgm:${k}><rdf:Seq>${meta.ch.map((c) => `<rdf:li>${num(c[f])}</rdf:li>`).join('')}</rdf:Seq></hdrgm:${k}>`;
    }
    return xmpSegment(
      `<rdf:Description rdf:about="" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0"${attrs}` +
      ` hdrgm:HDRCapacityMin="${num(meta.baseHeadroom)}" hdrgm:HDRCapacityMax="${num(meta.altHeadroom)}" hdrgm:BaseRenditionIsHDR="False"` +
      (elems ? `>${elems}</rdf:Description>` : '/>'));
  }

  function primaryXmp(gainLength) {
    return xmpSegment(
      '<rdf:Description rdf:about="" xmlns:Container="http://ns.google.com/photos/1.0/container/"' +
      ' xmlns:Item="http://ns.google.com/photos/1.0/container/item/" xmlns:hdrgm="http://ns.adobe.com/hdr-gain-map/1.0/" hdrgm:Version="1.0">' +
      '<Container:Directory><rdf:Seq>' +
      '<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg"/></rdf:li>' +
      `<rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="GainMap" Item:Mime="image/jpeg" Item:Length="${gainLength}"/></rdf:li>` +
      '</rdf:Seq></Container:Directory></rdf:Description>');
  }

  /* ------------------------------------------------------------
     JPEG segments
     ------------------------------------------------------------ */
  function segment(marker, payload) {
    const out = new Uint8Array(4 + payload.length);
    out[0] = 0xFF; out[1] = marker;
    out[2] = (payload.length + 2) >> 8; out[3] = (payload.length + 2) & 0xFF;
    out.set(payload, 4);
    return out;
  }

  // Header segments up to the image data: [{ marker, start, data, end }]
  function segments(u8) {
    const out = [];
    if (u8[0] !== 0xFF || u8[1] !== 0xD8) return out;
    let p = 2;
    while (p + 4 <= u8.length && u8[p] === 0xFF) {
      const marker = u8[p + 1];
      if (marker === 0xFF) { p++; continue; }
      if (marker === 0xDA || marker === 0xD9) break;
      const len = (u8[p + 2] << 8) | u8[p + 3];
      out.push({ marker, start: p, data: p + 4, end: p + 2 + len });
      p += 2 + len;
    }
    return out;
  }

  const isIccSeg = (u8, s) => s.marker === 0xE2 && startsWith(u8, s.data, 'ICC_PROFILE\0');
  const isIsoSeg = (u8, s) => s.marker === 0xE2 && startsWith(u8, s.data, ISO_URN + '\0');
  const isXmpSeg = (u8, s) => s.marker === 0xE1 && startsWith(u8, s.data, XMP_NS + '\0');

  // The same JPEG without its colour profile, so the browser shows the raw
  // gain values instead of colour-converting them.
  function withoutIcc(u8) {
    const keep = [], segs = segments(u8);
    let p = 2;
    keep.push(u8.subarray(0, 2));
    for (const s of segs) {
      if (isIccSeg(u8, s)) { keep.push(u8.subarray(p, s.start)); p = s.end; }
    }
    keep.push(u8.subarray(p));
    return concat(keep);
  }

  function jpegGainInfo(u8) {
    for (const s of segments(u8)) {
      if (isIsoSeg(u8, s)) {
        const m = parseIso(u8, s.data + ISO_URN.length + 1, s.end);
        if (m) return { meta: m };
      }
    }
    for (const s of segments(u8)) {
      if (!isXmpSeg(u8, s)) continue;
      const xml = ascii(u8, s.data + XMP_NS.length + 1, s.end);
      const m = parseHdrgmXmp(xml);
      if (m) return { meta: m };
      if (/HDRGainMap/.test(xml)) {
        const v = /HDRGainMapVersion[^0-9]*(\d+)/.exec(xml);
        const h = /HDRGainMapHeadroom[^0-9.]*([\d.]+)/.exec(xml);
        return { apple: { version: v ? +v[1] : 0, headroom: h ? +h[1] : 0 } };
      }
    }
    return null;
  }

  // A JPEG's gain map lives in a second image listed by its MPF (Multi-Picture) table
  function fromJpeg(u8) {
    const mpf = segments(u8).find((s) => s.marker === 0xE2 && startsWith(u8, s.data, 'MPF\0'));
    if (!mpf) return null;
    const t = mpf.data + 4, dv = view(u8);
    const le = u8[t] === 0x49;
    const u16 = (o) => dv.getUint16(t + o, le), u32 = (o) => dv.getUint32(t + o, le);
    const ifd = u32(4), n = u16(ifd);
    let entries = null;
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12;
      if (u16(e) === 0xB002) {
        const count = u32(e + 4), off = count <= 4 ? e + 8 : u32(e + 8);
        entries = [];
        for (let j = 0; j + 16 <= count; j += 16) entries.push({ size: u32(off + j + 4), offset: u32(off + j + 8) });
      }
    }
    if (!entries) return null;
    for (const en of entries.slice(1)) {
      const start = t + en.offset;
      if (!en.offset || start + en.size > u8.length || u8[start] !== 0xFF || u8[start + 1] !== 0xD8) continue;
      const img = u8.subarray(start, start + en.size);
      const info = jpegGainInfo(img);
      if (info) return { ...info, image: withoutIcc(img), type: 'image/jpeg' };
    }
    return null;
  }

  /* ------------------------------------------------------------
     HEIC: find the gain map item, and make a copy whose main picture is the
     gain map, so the browser's own HEIC decoder can open it.
     ------------------------------------------------------------ */
  function* boxes(u8, s, e) {
    const dv = view(u8);
    let p = s;
    while (p + 8 <= e) {
      let size = dv.getUint32(p), h = 8;
      const type = ascii(u8, p + 4, p + 8);
      if (size === 1) { size = Number(dv.getBigUint64(p + 8)); h = 16; } else if (size === 0) size = e - p;
      if (size < h || p + size > e) return;
      yield { type, start: p, data: p + h, end: p + size };
      p += size;
    }
  }

  function readHeif(u8) {
    const dv = view(u8);
    const meta = [...boxes(u8, 0, u8.length)].find((b) => b.type === 'meta');
    if (!meta) return null;
    const kids = {};
    for (const b of boxes(u8, meta.data + 4, meta.end)) kids[b.type] = b;
    if (!kids.iinf || !kids.iloc || !kids.iprp || !kids.pitm) return null;
    const H = { kids, items: {}, loc: {}, refs: [], props: [], assoc: {} };

    // pitm: the main picture
    { const v = u8[kids.pitm.data]; H.pitm = { at: kids.pitm.data + 4, size: v ? 4 : 2 }; }

    // iinf: item types; remember where each item's flags are
    {
      const b = kids.iinf, v = u8[b.data];
      for (const e of boxes(u8, b.data + 4 + (v ? 4 : 2), b.end)) {
        const ev = u8[e.data];
        if (ev < 2) continue;
        let q = e.data + 4;
        const id = ev === 2 ? dv.getUint16(q) : dv.getUint32(q); q += ev === 2 ? 2 : 4;
        q += 2;
        const type = ascii(u8, q, q + 4);
        let uri = '';
        if (type === 'uri ') {
          let z = q + 4; while (z < e.end && u8[z]) z++;          // item name
          let z2 = ++z; while (z2 < e.end && u8[z2]) z2++;        // URI type
          uri = ascii(u8, z, z2);
        }
        H.items[id] = { type, uri, flagsAt: e.data + 1 };
      }
    }
    // iloc: where each item's bytes are
    {
      const b = kids.iloc, v = u8[b.data];
      let p = b.data + 4;
      const os = u8[p] >> 4, ls = u8[p] & 15, bs = u8[p + 1] >> 4, is = v === 1 || v === 2 ? u8[p + 1] & 15 : 0;
      p += 2;
      const rd = (n) => { let x = 0; for (let i = 0; i < n; i++) x = x * 256 + u8[p + i]; p += n; return x; };
      const count = rd(v < 2 ? 2 : 4);
      for (let i = 0; i < count; i++) {
        const id = rd(v < 2 ? 2 : 4);
        let method = 0;
        if (v === 1 || v === 2) { method = u8[p + 1] & 15; p += 2; }
        p += 2;
        const base = rd(bs), ext = [];
        const ec = rd(2);
        for (let k = 0; k < ec; k++) { if (is) rd(is); const off = rd(os); ext.push([base + off, rd(ls)]); }
        H.loc[id] = { method, ext };
      }
    }
    // iref: links between items
    if (kids.iref) {
      const b = kids.iref, w = u8[b.data] ? 4 : 2;
      for (const r of boxes(u8, b.data + 4, b.end)) {
        let q = r.data;
        const rid = (n) => { let x = 0; for (let i = 0; i < n; i++) x = x * 256 + u8[q + i]; q += n; return x; };
        const from = rid(w), c = rid(2), to = [];
        for (let i = 0; i < c; i++) to.push(rid(w));
        H.refs.push({ type: r.type, from, to });
      }
    }
    // iprp: properties and which items use them
    {
      const ip = {};
      for (const b of boxes(u8, kids.iprp.data, kids.iprp.end)) ip[b.type] = b;
      if (!ip.ipco || !ip.ipma) return null;
      for (const b of boxes(u8, ip.ipco.data, ip.ipco.end)) {
        let extra = '';
        if (b.type === 'auxC') { let z = b.data + 4; while (z < b.end && u8[z]) z++; extra = ascii(u8, b.data + 4, z); }
        if (b.type === 'colr') extra = ascii(u8, b.data, b.data + 4);
        H.props.push({ type: b.type, extra });
      }
      const v = u8[ip.ipma.data], flags = u8[ip.ipma.data + 3];
      let p = ip.ipma.data + 4;
      const count = dv.getUint32(p); p += 4;
      for (let i = 0; i < count; i++) {
        const id = v < 1 ? dv.getUint16(p) : dv.getUint32(p); p += v < 1 ? 2 : 4;
        const k = u8[p++], list = [];
        for (let j = 0; j < k; j++) {
          const wide = flags & 1;
          const idx = wide ? dv.getUint16(p) & 0x7FFF : u8[p] & 0x7F;
          list.push({ at: p, wide, prop: idx ? H.props[idx - 1] : null });
          p += wide ? 2 : 1;
        }
        H.assoc[id] = list;
      }
    }
    return H;
  }

  function itemBytes(u8, H, id) {
    const l = H.loc[id];
    if (!l) return null;
    const base = l.method === 1 ? (H.kids.idat ? H.kids.idat.data : -1) : l.method === 0 ? 0 : -1;
    if (base < 0) return null;
    return concat(l.ext.map(([off, len]) => u8.subarray(base + off, base + off + len)));
  }

  function fromHeic(u8) {
    const H = readHeif(u8);
    if (!H) return null;
    let gainId = 0, meta = null, apple = null;
    const tmap = Object.keys(H.items).find((id) => H.items[id].type === 'tmap');
    if (tmap) {
      const ref = H.refs.find((r) => r.type === 'dimg' && r.from === +tmap);
      const data = itemBytes(u8, H, +tmap);
      if (ref && ref.to.length >= 2 && data && data[0] === 0) {
        meta = parseIso(data, 1, data.length);
        if (meta) gainId = ref.to[1];
      }
    }
    if (!gainId) {
      // Older iPhones: only Apple's own gain map, with its strength in XMP
      for (const id of Object.keys(H.assoc)) {
        if (H.assoc[id].some((a) => a.prop && a.prop.type === 'auxC' && a.prop.extra === APPLE_AUX)) { gainId = +id; break; }
      }
      if (!gainId) return null;
      const desc = H.refs.find((r) => r.type === 'cdsc' && r.to.includes(gainId) && H.items[r.from] && H.items[r.from].type === 'mime');
      const xml = desc ? ascii(itemBytes(u8, H, desc.from) || new Uint8Array(), 0, (itemBytes(u8, H, desc.from) || []).length) : '';
      const v = /HDRGainMapVersion[^0-9]*(\d+)/.exec(xml), h = /HDRGainMapHeadroom[^0-9.]*([\d.]+)/.exec(xml);
      apple = { version: v ? +v[1] : 0, headroom: h ? +h[1] : 0 };
    }
    if (!H.items[gainId]) return null;
    const image = gainOnlyHeic(u8, H, gainId);
    return image ? { image, type: 'image/heic', meta, apple } : null;
  }

  // A new, small HEIC holding only the gain map (a grid of tiles, or one picture).
  // The compressed tiles are copied as they are. The gain map's "auxiliary" tag and
  // its colour profile are left out, so it decodes as a plain picture with raw values
  // (its "full range" tag stays, or every value would come out one step off).
  function gainOnlyHeic(u8, H, gainId) {
    const box = (type, ...parts) => {
      const body = concat(parts), out = new Uint8Array(8 + body.length);
      view(out).setUint32(0, out.length); out.set(bytes(type), 4); out.set(body, 8);
      return out;
    };
    const full = (type, version, flags, ...parts) =>
      box(type, new Uint8Array([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]), ...parts);
    const u16 = (...v) => { const o = new Uint8Array(v.length * 2), d = view(o); v.forEach((x, i) => d.setUint16(i * 2, x)); return o; };
    const u32 = (...v) => { const o = new Uint8Array(v.length * 4), d = view(o); v.forEach((x, i) => d.setUint32(i * 4, x)); return o; };

    const grid = H.items[gainId].type === 'grid';
    const tiles = grid ? ((H.refs.find((r) => r.type === 'dimg' && r.from === gainId) || {}).to || []) : [];
    if (grid && !tiles.length) return null;
    const ids = [gainId, ...tiles];
    if (ids.some((id) => id > 0xFFFF || !H.loc[id] || !H.items[id])) return null;
    if (tiles.some((id) => H.loc[id].method !== 0)) return null;

    // Properties actually needed, copied over as raw boxes
    const ipcoBox = [...boxes(u8, H.kids.iprp.data, H.kids.iprp.end)].find((b) => b.type === 'ipco');
    const raw = [...boxes(u8, ipcoBox.data, ipcoBox.end)];
    const used = new Map();
    const assoc = ids.map((id) => (H.assoc[id] || []).filter((a) => a.prop && a.prop.type !== 'auxC' && !(a.prop.type === 'colr' && a.prop.extra !== 'nclx')).map((a) => {
      const old = H.props.indexOf(a.prop);
      if (!used.has(old)) used.set(old, used.size + 1);
      const essential = (a.wide ? u8[a.at] : u8[a.at]) & 0x80;
      return essential | used.get(old);
    }));
    if (used.size > 127) return null;
    const ipco = box('ipco', ...[...used.keys()].map((old) => u8.subarray(raw[old].start, raw[old].end)));
    const ipma = full('ipma', 0, 0, u32(ids.length), ...ids.map((id, i) => concat([u16(id), new Uint8Array([assoc[i].length, ...assoc[i]])])));

    const infe = (id, hidden) => full('infe', 2, hidden ? 1 : 0, u16(id, 0), bytes(H.items[id].type), new Uint8Array([0]));
    const iinf = full('iinf', 0, 0, u16(ids.length), ...ids.map((id) => infe(id, id !== gainId)));
    const iref = grid ? full('iref', 0, 0, box('dimg', u16(gainId, tiles.length, ...tiles))) : new Uint8Array(0);
    const gridBytes = grid ? itemBytes(u8, H, gainId) : null;
    const idat = grid ? box('idat', gridBytes) : new Uint8Array(0);

    // Picture data, in order, for the new mdat
    const chunks = [];
    const extentsOf = (id) => H.loc[id].ext.map(([off, len]) => { chunks.push(u8.subarray(off, off + len)); return len; });
    const lens = ids.map((id) => (id === gainId && grid ? null : extentsOf(id)));

    const ftyp = box('ftyp', bytes('heic'), u32(0), bytes('mif1heic'));
    const hdlr = full('hdlr', 0, 0, u32(0), bytes('pict'), u32(0, 0, 0), new Uint8Array([0]));
    const pitm = full('pitm', 0, 0, u16(gainId));
    const build = (mdatData) => {
      let at = mdatData;
      const entries = ids.map((id, i) => {
        if (id === gainId && grid) return concat([u16(id, 1, 0, 1), u32(0, gridBytes.length)]);
        const ext = lens[i].map((len) => { const e = u32(at, len); at += len; return e; });
        return concat([u16(id, 0, 0, ext.length), ...ext]);
      });
      const iloc = full('iloc', 1, 0, new Uint8Array([0x44, 0x00]), u16(ids.length), ...entries);
      return full('meta', 0, 0, hdlr, pitm, iloc, iinf, iref, box('iprp', ipco, ipma), idat);
    };
    const size = build(0).length;
    const meta = build(ftyp.length + size + 8);
    const mdat = box('mdat', ...chunks);
    return concat([ftyp, meta, mdat]);
  }

  /* ------------------------------------------------------------
     Apple's own gain maps (no ISO numbers): turned into ISO form.
     HDR = SDR × (1 + (headroom − 1) × g), with g the gain value made linear.
     ------------------------------------------------------------ */
  function appleHeadroom(apple, maker) {
    if (apple && apple.headroom > 1) return apple.headroom;
    if (!maker || typeof maker[33] !== 'number' || typeof maker[48] !== 'number') return 0;
    const a = maker[33], b = maker[48];
    const stops = a < 1 ? (b <= 0.01 ? -20 * b + 1.8 : -0.101 * b + 1.601)
                        : (b <= 0.01 ? -70 * b + 3 : -0.303 * b + 2.303);
    return Math.pow(2, Math.max(stops, 0));
  }
  function appleToIso(headroom) {
    const top = Math.log2(headroom);
    const lin = (v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
    const lut = new Uint8Array(256);
    for (let i = 0; i < 256; i++) lut[i] = Math.round(255 * Math.log2(1 + (headroom - 1) * lin(i / 255)) / top);
    return {
      meta: { baseHeadroom: 0, altHeadroom: top, useBase: true, backward: false, ch: [{ min: 0, max: top, gamma: 1, baseOffset: 0, altOffset: 0 }] },
      lut,
    };
  }

  /* ------------------------------------------------------------
     Public: find the gain map in a photo file
     → { image: bytes to decode, type, meta, lut? } or null
     ------------------------------------------------------------ */
  function extract(u8, maker) {
    let g = null;
    try {
      if (u8[0] === 0xFF && u8[1] === 0xD8) g = fromJpeg(u8);
      else if (ascii(u8, 4, 8) === 'ftyp') g = fromHeic(u8);
    } catch { g = null; }
    if (!g) return null;
    if (!g.meta) {
      const h = appleHeadroom(g.apple, maker);
      if (!(h > 1)) return null;
      const conv = appleToIso(h);
      g.meta = conv.meta; g.lut = conv.lut;
    }
    if (g.meta.backward || !(g.meta.altHeadroom > g.meta.baseHeadroom)) return null;
    // We always apply the gain in the photo's own colour space. With a grey
    // gain map this gives the same result, and needs no extra colour profile.
    g.meta = { ...g.meta, useBase: true };
    return g;
  }

  /* ------------------------------------------------------------
     Public: a finished card JPEG + its gain map JPEG → one HDR JPEG
     ------------------------------------------------------------ */
  function assemble(primary, gain, meta) {
    const isoPayload = writeIso(meta);
    const gainSegs = [gainXmp(meta), segment(0xE2, concat([bytes(ISO_URN + '\0'), isoPayload]))];
    const g = concat([gain.subarray(0, 2), ...gainSegs, gain.subarray(2)]);

    // Keep the encoder's JFIF header first, then our tags
    const segs = segments(primary);
    const head = segs.length && segs[0].marker === 0xE0 ? segs[0].end : 2;
    const xmp = primaryXmp(g.length);
    const isoVersion = segment(0xE2, concat([bytes(ISO_URN + '\0'), new Uint8Array(4)]));
    const MPF_LEN = 4 + 4 + 82;                   // marker+length, "MPF\0", TIFF part
    const before = head + xmp.length + isoVersion.length;
    const total = primary.length + xmp.length + isoVersion.length + MPF_LEN;
    const tiffAt = before + 8;

    const tiff = new Uint8Array(82), dv = view(tiff);
    tiff.set([0x4D, 0x4D, 0x00, 0x2A]); dv.setUint32(4, 8);
    dv.setUint16(8, 3);
    const tag = (i, id, type, count, value) => {
      const e = 10 + i * 12;
      dv.setUint16(e, id); dv.setUint16(e + 2, type); dv.setUint32(e + 4, count);
      if (typeof value === 'string') tiff.set(bytes(value), e + 8); else dv.setUint32(e + 8, value);
    };
    tag(0, 0xB000, 7, 4, '0100');                 // MPF version
    tag(1, 0xB001, 4, 1, 2);                      // two pictures
    tag(2, 0xB002, 7, 32, 50);                    // the picture table, at 50
    dv.setUint32(46, 0);
    dv.setUint32(50, 0x030000); dv.setUint32(54, total); dv.setUint32(58, 0);
    dv.setUint32(66, 0);        dv.setUint32(70, g.length); dv.setUint32(74, total - tiffAt);
    const mpf = segment(0xE2, concat([bytes('MPF\0'), tiff]));

    return concat([primary.subarray(0, head), xmp, isoVersion, mpf, primary.subarray(head), g]);
  }

  // The bytes of a HEIC metadata item, found by its URI type (Apple keeps some
  // camera settings this way), or null
  function heicItemByUri(u8, uri) {
    try {
      if (ascii(u8, 4, 8) !== 'ftyp') return null;
      const H = readHeif(u8);
      const id = H && Object.keys(H.items).find((k) => H.items[k].uri === uri);
      return id ? itemBytes(u8, H, +id) : null;
    } catch { return null; }
  }

  root.FineHDR = { extract, assemble, neutral, parseIso, writeIso, fromJpeg, fromHeic, segments, heicItemByUri };
})(typeof window !== 'undefined' ? window : globalThis);
