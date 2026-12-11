// ============================================================
// BANNER — auto-scroll with dots
// ============================================================

(function () {
  const slides = document.querySelectorAll('.banner__slide');
  const dotsContainer = document.getElementById('bannerDots');
  if (!slides.length || !dotsContainer) return;

  // Blurred backdrop for each slide, from its own photo
  slides.forEach(slide => {
    // In multi-photo slides, the photo marked data-backdrop supplies the blur
    const img = slide.querySelector('img[data-backdrop]') || slide.querySelector('img');
    if (img) slide.style.setProperty('--slide-bg', `url("${img.src}")`);
  });

  let current = 0;
  let timer;

  // Build dots
  slides.forEach((_, i) => {
    const dot = document.createElement('button');
    dot.className = 'banner__dot' + (i === 0 ? ' active' : '');
    dot.setAttribute('aria-label', `Go to slide ${i + 1}`);
    dot.addEventListener('click', () => goTo(i));
    dotsContainer.appendChild(dot);
  });

  function goTo(index) {
    slides[current].parentElement.style.transform = `translateX(-${index * 100}%)`;
    dotsContainer.querySelectorAll('.banner__dot').forEach((d, i) => {
      d.classList.toggle('active', i === index);
    });
    current = index;
    resetTimer();
  }

  function next() {
    goTo((current + 1) % slides.length);
  }

  function resetTimer() {
    clearInterval(timer);
    timer = setInterval(next, 4000);
  }

  // Pause on hover
  const banner = document.querySelector('.banner');
  if (banner) {
    banner.addEventListener('mouseenter', () => clearInterval(timer));
    banner.addEventListener('mouseleave', resetTimer);
  }

  resetTimer();
})();
