// Landing behaviour: fade-up on scroll. Nothing here is needed to read the page.
(function () {
  document.documentElement.classList.add('js');
  var still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function ready(fn) { if (document.readyState !== 'loading') fn(); else document.addEventListener('DOMContentLoaded', fn); }
  ready(function () {
    if (!still) parallax();
    var items = Array.prototype.slice.call(document.querySelectorAll('.reveal'));
    if (still || !('IntersectionObserver' in window)) { items.forEach(function (e) { e.classList.add('in'); }); return; }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } });
    }, { rootMargin: '0px 0px -8% 0px' });
    items.forEach(function (e) { io.observe(e); });
  });
  // Parallax: art drifts inside its frame, the phone floats, the hero copy lags and fades.
  function parallax() {
    var arts = [].slice.call(document.querySelectorAll('.art:not(.stage-art)'));
    var layers = [].slice.call(document.querySelectorAll('[data-speed]'));
    var phone = document.querySelector('.phone'), copy = document.querySelector('.hero-copy'), t = 0;
    function run() {
      t = 0;
      var vh = innerHeight;
      arts.forEach(function (a) {
        var r = a.getBoundingClientRect();
        if (r.bottom < 0 || r.top > vh) return;
        var p = Math.max(-1, Math.min(1, (r.top + r.height / 2 - vh / 2) / vh));
        a.style.setProperty('--py', (-p * r.height * 0.14).toFixed(1) + 'px');
      });
      layers.forEach(function (l) { l.style.setProperty('--hy', (Math.min(scrollY, vh * 1.5) * l.dataset.speed).toFixed(1) + 'px'); });
      if (phone) { var q = phone.getBoundingClientRect(); phone.style.setProperty('--fy', ((q.top + q.height / 2 - vh / 2) * -0.08).toFixed(1) + 'px'); }
      if (copy) { var y = Math.min(scrollY, vh); copy.style.transform = 'translate3d(0,' + (y * 0.18).toFixed(1) + 'px,0)'; copy.style.opacity = (1 - y / vh * 0.9).toFixed(2); }
    }
    function on() { if (!t) t = requestAnimationFrame(run); }
    addEventListener('scroll', on, { passive: true }); addEventListener('resize', on); run();
  }
})();
