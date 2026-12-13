// ============================================================
// NAV — shared across all pages
// ============================================================

(function () {
  // Content is only hidden for reveal animations when this script runs
  document.documentElement.classList.add('js');

  const nav = document.querySelector('.nav');
  const hamburger = document.querySelector('.nav__hamburger');
  const mobileMenu = document.querySelector('.nav__mobile');

  function closeMenu() {
    if (!hamburger || !mobileMenu) return;
    hamburger.classList.remove('open');
    mobileMenu.classList.remove('open');
    hamburger.setAttribute('aria-expanded', false);
  }

  if (hamburger && mobileMenu) {
    hamburger.addEventListener('click', () => {
      const open = hamburger.classList.toggle('open');
      mobileMenu.classList.toggle('open', open);
      hamburger.setAttribute('aria-expanded', open);
    });

    // Close on link click, outside click, or Escape
    mobileMenu.querySelectorAll('a').forEach(a => a.addEventListener('click', closeMenu));
    document.addEventListener('click', (e) => {
      if (!mobileMenu.contains(e.target) && !hamburger.contains(e.target)) closeMenu();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

    // Collapse when viewport widens past mobile breakpoint
    window.matchMedia('(min-width: 641px)').addEventListener('change', (e) => {
      if (e.matches) closeMenu();
    });
  }

  // Images can't be saved with right-click or long-press, or dragged out
  const isPicture = (t) => t instanceof Element && t.closest('img, canvas');
  document.addEventListener('contextmenu', (e) => { if (isPicture(e.target)) e.preventDefault(); });
  document.addEventListener('dragstart', (e) => { if (isPicture(e.target)) e.preventDefault(); });

  // Logo dots settle in once; afterwards only the hover ripple runs
  const mark = document.querySelector('.nav__logo-mark');
  if (mark) setTimeout(() => mark.classList.add('settled'), 1400);

  // Deepen the nav's shadow once the page scrolls
  if (nav) {
    const onScroll = () => nav.classList.toggle('scrolled', window.scrollY > 8);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // Active link highlight based on current page
  const path = window.location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.nav__links a, .nav__mobile a').forEach(a => {
    const href = a.getAttribute('href').split('/').pop();
    if (href === path) a.classList.add('active');
  });

  // ------------------------------------------------------------
  // Hidden: tap the logo five times quickly to unlock the dot
  // sketchpad. Taps are remembered for a few seconds across page
  // loads, because on other pages each tap goes home first.
  // ------------------------------------------------------------
  const logo = document.querySelector('.nav__logo');
  const scriptSrc = document.currentScript ? document.currentScript.src : '';
  const assetBase = scriptSrc.replace(/nav\.js(\?.*)?$/, '');
  const assetVer = scriptSrc.includes('?') ? '?' + scriptSrc.split('?')[1] : '';
  const TAPS = 'logo-taps', TAP_WINDOW = 4000, TAPS_NEEDED = 5;

  function readTaps() {
    try { return JSON.parse(sessionStorage.getItem(TAPS) || '[]'); } catch (e) { return []; }
  }
  function writeTaps(t) {
    try { sessionStorage.setItem(TAPS, JSON.stringify(t)); } catch (e) { /* ignore */ }
  }

  function nudgeLogo() {
    logo.classList.remove('tapped');
    void logo.offsetWidth; // restart the animation
    logo.classList.add('tapped');
    setTimeout(() => logo.classList.remove('tapped'), 900);
  }

  function load(tag, attrs) {
    return new Promise((resolve, reject) => {
      const el = Object.assign(document.createElement(tag), attrs);
      el.onload = resolve;
      el.onerror = reject;
      document.head.appendChild(el);
    });
  }

  let secret = null;
  async function unlockSketchpad() {
    if (!window.DotSketch) {
      await Promise.all([
        load('link', { rel: 'stylesheet', href: assetBase + 'sketchpad.css' + assetVer }),
        load('script', { src: assetBase + 'sketchpad.js' + assetVer }),
      ]);
    }
    if (!secret || !secret.isConnected) {
      secret = document.createElement('dialog');
      secret.className = 'secret';
      secret.setAttribute('aria-labelledby', 'secret-title');
      secret.innerHTML = `
        <div class="secret__head">
          <div>
            <h2 class="secret__title" id="secret-title">You found the dot sketchpad!</h2>
            <p class="secret__text">Click or drag to light up dots.</p>
          </div>
          <button type="button" class="secret__close" aria-label="Close sketchpad">×</button>
        </div>
        <div class="secret__pad"></div>`;
      document.body.appendChild(secret);
      secret.querySelector('.secret__close').addEventListener('click', () => secret.close());
      // Clicking the dimmed backdrop closes it too
      secret.addEventListener('click', (e) => { if (e.target === secret) secret.close(); });
      secret.showModal();
      window.DotSketch.mount(secret.querySelector('.secret__pad'));
    } else {
      secret.showModal();
    }
  }

  if (logo) {
    const samePage = () => {
      try {
        const strip = (p) => p.replace(/index\.html$/, '');
        return strip(new URL(logo.href, location.href).pathname) === strip(location.pathname);
      } catch (e) { return false; }
    };

    logo.addEventListener('click', (e) => {
      const now = Date.now();
      const taps = readTaps().filter(t => now - t < TAP_WINDOW);
      taps.push(now);

      if (taps.length >= TAPS_NEEDED) {
        e.preventDefault();
        writeTaps([]);
        nudgeLogo();
        closeMenu();
        unlockSketchpad().catch(() => { /* if it can't load, the logo just stays a logo */ });
        return;
      }
      writeTaps(taps);

      // Already home: stay put and scroll up instead of reloading
      if (samePage()) {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      if (taps.length >= 3) nudgeLogo();
    });

    // Arriving mid-sequence from another page: keep the hint going
    const pending = readTaps().filter(t => Date.now() - t < TAP_WINDOW);
    if (pending.length >= 3) nudgeLogo();
  }

  // ------------------------------------------------------------
  // Scroll reveal — gentle, staggered among siblings
  // ------------------------------------------------------------
  const autoReveal = [
    '.hero__text', '.hero__photo',
    '.page-wrap > details',
    '.projects-header .page-wrap',
    '.timeline__year-label', '.project-card',
    '.proj-header',
  ];
  document.querySelectorAll(autoReveal.join(',')).forEach(el => el.classList.add('reveal'));

  const revealEls = Array.from(document.querySelectorAll('.reveal'));

  // Stagger elements that share a parent
  const counts = new Map();
  revealEls.forEach(el => {
    const n = counts.get(el.parentElement) || 0;
    counts.set(el.parentElement, n + 1);
    el.style.transitionDelay = Math.min(n * 90, 360) + 'ms';
  });

  // Once revealed, hand transitions back to the element's own hover styles
  function show(el) {
    el.classList.add('visible');
    const delay = parseFloat(el.style.transitionDelay) || 0;
    setTimeout(() => {
      el.classList.remove('reveal', 'visible');
      el.style.transitionDelay = '';
    }, delay + 1000);
  }

  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          show(e.target);
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    revealEls.forEach(el => io.observe(el));

    // Safety net: anything still hidden that is already on screen
    setTimeout(() => {
      revealEls.forEach(el => {
        if (el.classList.contains('visible') || !el.classList.contains('reveal')) return;
        const r = el.getBoundingClientRect();
        if (r.top < window.innerHeight && r.bottom > 0) { show(el); io.unobserve(el); }
      });
    }, 1200);
  } else {
    revealEls.forEach(show);
  }
})();
