// ============================================================
// DOT SKETCHPAD — a grid of dots you can light up and draw on,
// in a handful of colours. Used by the 404 page and by the
// hidden logo easter egg. Every visit starts with a blank pad.
//   DotSketch.mount(element) builds the pad inside element.
// ============================================================

(function () {
  if (window.DotSketch) return;

  // Index 0 means "off". Ink follows the page's text colour (light or dark mode).
  const PALETTE = [
    null,
    { name: 'Ink',    css: 'var(--text-primary)' },
    { name: 'Orange', css: '#E2553A' },
    { name: 'Amber',  css: '#E9A23B' },
    { name: 'Green',  css: '#2FA36B' },
    { name: 'Blue',   css: '#2F6FDB' },
    { name: 'Violet', css: '#8A5CD6' },
  ];

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function mount(host) {
    const swatches = PALETTE.map((p, k) => p && `
          <button type="button" class="sketch__swatch" role="radio" aria-checked="${k === 1}"
            aria-label="${p.name}" data-color="${k}" style="--swatch: ${p.css}"></button>`).join('');

    host.innerHTML = `
      <div class="sketch">
        <canvas class="sketch__canvas" tabindex="0" role="img"
          aria-label="Dot sketchpad. Click or drag to light dots. With the keyboard, use the arrow keys to move and Space to toggle a dot."></canvas>
        <div class="sketch__bar">
          <div class="sketch__colors" role="radiogroup" aria-label="Dot colour">${swatches}
          </div>
          <button type="button" class="btn btn-ghost" data-act="clear">Clear</button>
          <button type="button" class="btn btn-ghost" data-act="invert">Invert</button>
          <button type="button" class="btn btn-ghost" data-act="save">Save image</button>
          <span class="sketch__hint">click · drag · arrows + space</span>
        </div>
      </div>`;

    const canvas = host.querySelector('canvas');
    const ctx = canvas.getContext('2d');

    // Grid size is chosen once, from the space available
    const narrow = (host.clientWidth || window.innerWidth) < 560;
    const COLS = narrow ? 18 : 36;
    const ROWS = narrow ? 15 : 16;
    const N = COLS * ROWS;

    const on = new Uint8Array(N);      // colour drawn at each dot, 0 = off
    const hue = new Uint8Array(N);     // colour last shown, kept while a dot fades out
    const level = new Float32Array(N); // 0..1, eased toward on/off for a soft pop
    let colors = [], bg = '#fff';
    let current = 1;                   // selected colour
    let pitch = 0, dpr = 1;
    let cursor = -1;                   // keyboard cursor, shown while focused
    let raf = 0;

    const idx = (c, r) => r * COLS + c;

    function paint(i, k) {
      if (k && on[i] !== k) {
        if (on[i]) level[i] = Math.min(level[i], 0.55); // re-pop when recolouring
        hue[i] = k;
      }
      on[i] = k;
    }

    // Resolve the palette (Ink depends on light or dark mode)
    function readColors() {
      const cs = getComputedStyle(document.documentElement);
      const ink = cs.getPropertyValue('--text-primary').trim() || '#111';
      colors = PALETTE.map(p => p && (p.css.startsWith('var(') ? ink : p.css));
      bg = cs.getPropertyValue('--surface').trim() || '#fff';
    }

    function resize() {
      const w = host.querySelector('.sketch').clientWidth;
      if (!w) return;
      pitch = w / COLS;
      dpr = window.devicePixelRatio || 1;
      canvas.style.height = pitch * ROWS + 'px';
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(pitch * ROWS * dpr);
      render();
    }

    function render() {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const rOn = pitch * 0.36, rOff = pitch * 0.12;
      let moving = false;
      for (let i = 0; i < N; i++) {
        const target = on[i] ? 1 : 0;
        if (reduceMotion.matches) level[i] = target;
        else {
          const d = target - level[i];
          if (Math.abs(d) > 0.01) { level[i] += d * 0.28; moving = true; }
          else level[i] = target;
        }
        const t = level[i];
        ctx.fillStyle = t > 0.01 && hue[i] ? colors[hue[i]] : colors[1];
        ctx.globalAlpha = 0.16 + 0.84 * t;
        ctx.beginPath();
        ctx.arc((i % COLS + 0.5) * pitch, (Math.floor(i / COLS) + 0.5) * pitch, rOff + (rOn - rOff) * t, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (cursor >= 0 && document.activeElement === canvas) {
        ctx.strokeStyle = colors[current];
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.arc((cursor % COLS + 0.5) * pitch, (Math.floor(cursor / COLS) + 0.5) * pitch, pitch * 0.46, 0, Math.PI * 2);
        ctx.stroke();
      }
      raf = moving ? requestAnimationFrame(render) : 0;
    }

    const kick = () => { if (!raf) raf = requestAnimationFrame(render); };

    // ---- Pointer drawing. The first dot decides: tapping a dot already
    //      in the chosen colour erases; anything else paints. ----
    let drawing = false, mode = 1, last = -1;

    function cellAt(e) {
      const rect = canvas.getBoundingClientRect();
      const c = Math.floor((e.clientX - rect.left) / pitch);
      const r = Math.floor((e.clientY - rect.top) / pitch);
      return c >= 0 && c < COLS && r >= 0 && r < ROWS ? idx(c, r) : -1;
    }

    // Fill the cells between two points so fast strokes leave no gaps
    function stroke(a, b) {
      let c0 = a % COLS, r0 = Math.floor(a / COLS);
      const c1 = b % COLS, r1 = Math.floor(b / COLS);
      const dc = Math.abs(c1 - c0), dr = -Math.abs(r1 - r0);
      const sc = c0 < c1 ? 1 : -1, sr = r0 < r1 ? 1 : -1;
      let err = dc + dr;
      for (;;) {
        paint(idx(c0, r0), mode);
        if (c0 === c1 && r0 === r1) break;
        const e2 = 2 * err;
        if (e2 >= dr) { err += dr; c0 += sc; }
        if (e2 <= dc) { err += dc; r0 += sr; }
      }
    }

    canvas.addEventListener('pointerdown', (e) => {
      const i = cellAt(e);
      if (i < 0) return;
      e.preventDefault();
      drawing = true;
      mode = on[i] === current ? 0 : current;
      paint(i, mode);
      last = i;
      cursor = -1;
      canvas.setPointerCapture(e.pointerId);
      kick();
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const i = cellAt(e);
      if (i < 0 || i === last) return;
      stroke(last < 0 ? i : last, i);
      last = i;
      kick();
    });
    const end = () => { drawing = false; last = -1; };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    // ---- Keyboard: arrows move, Space or Enter toggles ----
    canvas.addEventListener('focus', () => { if (cursor < 0) cursor = idx(Math.floor(COLS / 2), Math.floor(ROWS / 2)); kick(); });
    canvas.addEventListener('blur', kick);
    canvas.addEventListener('keydown', (e) => {
      let c = cursor % COLS, r = Math.floor(cursor / COLS);
      if (e.key === 'ArrowLeft') c = Math.max(0, c - 1);
      else if (e.key === 'ArrowRight') c = Math.min(COLS - 1, c + 1);
      else if (e.key === 'ArrowUp') r = Math.max(0, r - 1);
      else if (e.key === 'ArrowDown') r = Math.min(ROWS - 1, r + 1);
      else if (e.key === ' ' || e.key === 'Enter') paint(cursor, on[cursor] === current ? 0 : current);
      else return;
      e.preventDefault();
      cursor = idx(c, r);
      kick();
    });

    // ---- Toolbar: colours and actions ----
    const bar = host.querySelector('.sketch__bar');
    bar.addEventListener('click', (e) => {
      const sw = e.target.closest('[data-color]');
      if (sw) {
        current = +sw.dataset.color;
        bar.querySelectorAll('[data-color]').forEach(b => b.setAttribute('aria-checked', b === sw));
        kick();
        return;
      }
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (act === 'clear') on.fill(0);
      if (act === 'invert') for (let i = 0; i < N; i++) paint(i, on[i] ? 0 : current);
      if (act === 'save') return download();
      kick();
    });

    // Export the lit dots on a solid background
    function download() {
      const p = 24, out = document.createElement('canvas');
      out.width = COLS * p + p * 2;
      out.height = ROWS * p + p * 2;
      const o = out.getContext('2d');
      o.fillStyle = bg;
      o.fillRect(0, 0, out.width, out.height);
      for (let i = 0; i < N; i++) {
        if (!on[i]) continue;
        o.fillStyle = colors[on[i]];
        o.beginPath();
        o.arc(p + (i % COLS + 0.5) * p, p + (Math.floor(i / COLS) + 0.5) * p, p * 0.36, 0, Math.PI * 2);
        o.fill();
      }
      const a = document.createElement('a');
      a.download = 'dot-sketch.png';
      a.href = out.toDataURL('image/png');
      a.click();
    }

    // ---- Start blank ----
    readColors();
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { readColors(); kick(); });
    if ('ResizeObserver' in window) new ResizeObserver(resize).observe(host.querySelector('.sketch'));
    window.addEventListener('resize', resize);
    resize();
    kick();

    return { canvas, resize };
  }

  window.DotSketch = { mount };
})();
