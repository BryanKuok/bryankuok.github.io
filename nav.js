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
