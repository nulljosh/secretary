// Hero scene, after Plank and Keyrate. The thread under the title plays two real flows from the product, a call that
// ends in a text to Joshua and an outbound errand, lighting four stages in turn while a status strip prints what is
// happening. Loose dial keys drift at three depths. Every layer eases toward the scroll position at its own speed and
// leans away from the pointer on desktop. Reduced motion gets a still scene.
(function () {
  var still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var el = function (t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  var wait = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  // the words are the ones in the real test call and the real outbound example
  var SCENES = [
    { cmd: 'call +1 604 262 1424', file: 'call, +1 604 262 1424', stages: ['ring', 'answer', 'listen', 'text'], beats: [
      { s: 0, say: 'ringing' },
      { s: 1, say: 'picked up' },
      { s: 2, say: 'listening', head: 'Call, 3:43 PM', text: 'Hi, this is Dave from Fraser Valley Plumbing. Can you tell Joshua we can come Friday at 10 to fix the leak? My number is 604 555 0199.' },
      { s: 3, say: 'texted to Joshua', head: 'Text to Joshua, 3:44 PM', mine: true, text: 'Call from +16042621424: Hi, this is Dave from Fraser Valley Plumbing. Can you tell Joshua, we can come Friday at 10 to fix the leak...' }
    ] },
    { cmd: 'text it: call', file: 'text, +1 604 262 1424', stages: ['queue', 'dial', 'hold', 'text'], beats: [
      { s: 0, say: 'queued', head: 'You', mine: true, text: 'call +18005551234 get my phone bill down from $120' },
      { s: 1, say: 'dialing' },
      { s: 2, say: 'on hold, working the phone menu' },
      { s: 3, say: 'texting you the outcome' }
    ] }
  ];

  var board = document.getElementById('board'), ground = document.querySelector('.ground');
  var cmd = document.getElementById('rCmd'), said = document.getElementById('rSaid');
  var thread, out, file, stages = [];
  if (board) {
    var ed = board.appendChild(el('div', 'ed')), bar = ed.appendChild(el('div', 'ed-bar'));
    bar.appendChild(el('i')); bar.appendChild(el('i')); bar.appendChild(el('i'));
    file = bar.appendChild(el('b'));
    var st = bar.appendChild(el('span', 'stages'));
    for (var i = 0; i < 4; i++) stages.push(st.appendChild(el('span')));
    thread = ed.appendChild(el('div', 'thread')); out = ed.appendChild(el('pre', 'ed-out'));
  }

  var onscreen = true, hero = document.querySelector('.hero');
  if ('IntersectionObserver' in window && hero) new IntersectionObserver(function (es) { onscreen = es[0].isIntersecting; }).observe(hero);
  var awake = function () { return (document.hidden || !onscreen) ? wait(400).then(awake) : Promise.resolve(); };

  function lit(n) { stages.forEach(function (s, i) { s.className = i < n ? 'done' : i === n ? 'on' : ''; }); }
  function say(sc, lines) { out.textContent = ''; var h = out.appendChild(el('b', '', '$ ' + sc.cmd)); out.appendChild(document.createTextNode(lines.length ? '\n' + lines.join('\n') : '')); return h; }
  function bubble(b) {
    if (b.head) thread.appendChild(el('p', 'when', b.head));
    return thread.appendChild(el('p', 'bub' + (b.mine ? ' r' : ''), ''));
  }

  function play(sc) {
    file.textContent = sc.file; thread.textContent = ''; lit(-1); cmd.textContent = sc.cmd; said.textContent = '';
    stages.forEach(function (s, i) { s.textContent = sc.stages[i]; });
    var lines = [];
    if (still) {
      sc.beats.forEach(function (b) { if (b.text) bubble(b).textContent = b.text; if (b.say) lines.push(b.say); });
      lit(4); say(sc, lines.slice(-2)); said.textContent = lines[lines.length - 1]; return Promise.resolve();
    }
    say(sc, lines);
    return sc.beats.reduce(function (p, b) {
      return p.then(awake).then(function () {
        lit(b.s); lines.push(b.say); say(sc, lines.slice(-3)); said.textContent = b.say + '...';
        if (!b.text) return wait(900);
        var node = bubble(b); node.classList.add('typing'); var q = wait(200);
        b.text.split('').forEach(function (ch) { q = q.then(awake).then(function () { node.textContent += ch; return wait(ch === ' ' ? 10 : 14 + Math.random() * 16); }); });
        return q.then(function () { node.classList.remove('typing'); return wait(700); });
      });
    }, Promise.resolve()).then(function () { lit(4); said.textContent = lines[lines.length - 1]; return wait(3400); });
  }
  if (board) {
    if (still) play(SCENES[0]);
    else (function loop(i) { play(SCENES[i % SCENES.length]).then(function () { loop(i + 1); }); })(0);
  }

  // loose dial keys at three depths; the middle stays clear for the title
  var sky = document.getElementById('sky'), layers = [];
  if (sky) {
    var seed = 7, rnd = function () { return (seed = (seed * 16807) % 2147483647) / 2147483647; };
    var few = innerWidth < 600;
    var words = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#', '+1', '604', '262', '1424', 'sms', 'call', 'hold', '9 fr'];
    var depths = [
      { cls: 'far', n: 12, size: 22, lag: .7, o: .45, tilt: 10, spin: .02 },
      { cls: 'mid', n: 9, size: 36, lag: .35, o: .75, tilt: 20, spin: .04 },
      { cls: 'near', n: 6, size: 60, lag: -.35, o: .95, tilt: 34, spin: .08 }
    ];
    depths.forEach(function (d, di) {
      var layer = sky.appendChild(el('div', 'layer ' + d.cls));
      var n = few ? (d.cls === 'near' ? 0 : Math.ceil(d.n / 2)) : d.n;
      for (var i = 0; i < n; i++) {
        // stratified: alternate sides, each key its own slice of height, jittered so none pile up
        var side = i % 2, slot = Math.floor(i / 2), slots = Math.ceil(n / 2);
        var band = d.cls === 'far' ? 24 : 13;
        var x = side ? 96 - band + rnd() * band - 4 : 2 + rnd() * band;
        var y = 4 + (slot + .15 + rnd() * .7) * (64 / slots);
        if (few) y = i % 4 < 2 ? 8 + rnd() * 5 : 56 + rnd() * 12; // on a phone the words run edge to edge, so keys stay above and below
        var hot = d.cls !== 'far' && rnd() < .25;
        var t = layer.appendChild(el('span', 'tok' + (hot ? ' hot' : ''), words[(i * 7 + di * 5 + 2) % words.length]));
        t.style.cssText = 'left:' + x.toFixed(1) + '%;top:' + y.toFixed(1) + '%;--s:' + d.size + 'px;opacity:' + d.o + ';' +
          'animation-duration:' + (5 + rnd() * 5).toFixed(1) + 's;animation-delay:' + (-rnd() * 10).toFixed(1) + 's;--r:' + Math.round(rnd() * 30 - 15) + 'deg';
        t.dataset.spin = ((rnd() < .5 ? -1 : 1) * d.spin * (.6 + rnd() * .8)).toFixed(3);
      }
      layers.push({ layer: layer, lag: d.lag, tilt: d.tilt, toks: Array.prototype.slice.call(layer.children) });
    });
  }

  // parallax, eased toward the target each frame so a flick of the wheel glides; the copy lifts and fades
  var copy = document.querySelector('.hero-copy');
  if (still) return;
  var now = { y: scrollY, px: 0, py: 0 }, goal = { y: scrollY, px: 0, py: 0 }, running = false;
  function frame() {
    var moving = false;
    for (var k in now) { var dd = goal[k] - now[k]; now[k] = Math.abs(dd) < .05 ? goal[k] : now[k] + dd * .12; if (now[k] !== goal[k]) moving = true; }
    var y = now.y;
    if (y < innerHeight * 1.4) {
      if (ground) ground.style.transform = 'translate3d(' + (now.px * 8).toFixed(2) + 'px,' + (y * .55 + now.py * 5).toFixed(2) + 'px,0)';
      layers.forEach(function (L) {
        L.layer.style.transform = 'translate3d(' + (now.px * L.tilt).toFixed(2) + 'px,' + (y * L.lag + now.py * L.tilt * .6).toFixed(2) + 'px,0)';
        L.toks.forEach(function (t) { t.style.rotate = (y * t.dataset.spin).toFixed(2) + 'deg'; });
      });
      if (copy) { copy.style.transform = 'translate3d(0,' + (y * .2).toFixed(2) + 'px,0)'; copy.style.opacity = Math.max(0, 1 - y / (innerHeight * .7)); }
    }
    running = moving;
    if (moving) requestAnimationFrame(frame);
  }
  function kick() { if (!running) { running = true; requestAnimationFrame(frame); } }
  addEventListener('scroll', function () { goal.y = scrollY; kick(); }, { passive: true });
  if (matchMedia('(pointer: fine)').matches) addEventListener('pointermove', function (e) {
    goal.px = -(e.clientX / innerWidth - .5) * 2; goal.py = -(e.clientY / innerHeight - .5) * 2; kick();
  }, { passive: true });
})();
