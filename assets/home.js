'use strict';
// The home page plays the game's own puzzle: 26 seconds of weather, and a ship that needs 12 calm ones.
// The films show exactly the weather in the graph. Without films the puzzle still works.
(() => {
  const $ = id => document.getElementById(id);
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  // ---- The trailer -----------------------------------------------------------------------------------------
  // Its still picture has words on it, so the browser's own buttons stay away until it plays.

  const film = $('film'), go = $('film-start');
  const roll = () => { go.hidden = true; film.controls = true; film.focus({ preventScroll: true }); film.play().catch(() => { }); };
  film.controls = false;
  go.hidden = false;
  go.addEventListener('click', roll);
  document.querySelector('.actions [href="#trailer"]').addEventListener('click', roll);

  // ---- The recording ---------------------------------------------------------------------------------------

  const LENGTH = 26, NEED = 12, LAST = LENGTH - NEED;
  const parts = [
    { kind: 'gust', from: 0, to: 1.5 }, { kind: 'calm', from: 1.5, to: 6 }, { kind: 'rising', from: 6, to: 7.5 }, { kind: 'gust', from: 7.5, to: 10.5 },
    { kind: 'calm', from: 10.5, to: 23 }, { kind: 'rising', from: 23, to: 24.5 }, { kind: 'gust', from: 24.5, to: 26 }
  ];
  const record = $('record'), graph = $('graph'), wave = $('wave'), pane = $('window'), label = $('window-label');
  const verdict = $('verdict'), span = $('span'), head = $('head'), hold = $('hold'), view = $('view');
  let start = 2, touched = false;

  /** Small repeatable unrest, so the line looks measured and is the same on every visit. */
  const noise = t => { const n = i => { const s = Math.sin(i * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); }; const i = Math.floor(t), f = t - i; return n(i) + (n(i + 1) - n(i)) * f * f * (3 - 2 * f) - .5; };
  function height(t, part) {
    const u = (t - part.from) / (part.to - part.from), rough = noise(t * 9) + noise(t * 23 + 40) * .6;
    if (part.kind === 'calm') return 5 + rough * 4;
    if (part.kind === 'rising') return 9 + 27 * u + rough * 9;
    return 84 + rough * 13;
  }
  function draw() {
    const box = $('spans'), scale = $('scale');
    for (const p of parts) {
      let d = `M${p.from * 100} 100`;
      for (let t = p.from; t <= p.to + .001; t += .05) d += `L${(t * 100).toFixed(0)} ${(100 - Math.max(1.5, height(t, p))).toFixed(1)}`;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('class', p.kind); path.setAttribute('d', `${d}L${p.to * 100} 100Z`);
      wave.append(path);
      const name = document.createElement('b');
      name.className = p.kind; name.dataset.name = p.kind; name.style.left = `${p.from / LENGTH * 100}%`; name.style.width = `${(p.to - p.from) / LENGTH * 100}%`;
      box.append(name);
    }
    for (let s = 0; s <= 25; s += 5) { const n = document.createElement('span'); n.textContent = `${s} s`; n.style.left = `${s / LENGTH * 100}%`; scale.append(n); }
    fitNames();
  }
  // A name that does not fit its stretch is left out; the colour still says it.
  function fitNames() { for (const b of $('spans').children) { b.textContent = b.dataset.name; if (b.scrollWidth > b.clientWidth + 1) b.textContent = ''; } }

  const partAt = t => parts.find(p => t < p.to - .001) || parts[parts.length - 1];
  function judge(at) {
    const p = partAt(at);
    if (p.kind !== 'calm') return { safe: false, text: 'Not safe: it is already dangerous when the ship touches down.' };
    if (p.to - at >= NEED - .001) return { safe: true, text: 'Calm for all 12 seconds. The ship is on its way.' };
    const n = Math.round(p.to - at);
    return n < 1 ? { safe: false, text: 'Not safe: it is already dangerous when the ship touches down.' } : { safe: false, text: `Not safe: calm for ${n} second${n === 1 ? '' : 's'}, then the salt lifts. The ship needs 12.` };
  }
  const say = seconds => `${Number.isInteger(seconds) ? seconds : seconds.toFixed(1)} s`;

  function place(at, settle) {
    start = Math.min(LAST, Math.max(0, Math.round(at * 10) / 10));
    if (Math.abs(start - 10.75) < .62) start = Math.min(11, Math.max(10.5, start)); // close enough counts, as in the game
    const is = judge(start);
    record.classList.toggle('safe', is.safe);
    pane.style.left = `${start / LENGTH * 100}%`;
    label.textContent = is.safe ? '12 calm seconds' : '12 seconds';
    span.textContent = `${say(start)} to ${say(start + NEED)}`;
    pane.setAttribute('aria-valuenow', start); pane.setAttribute('aria-valuetext', `${say(start)} to ${say(start + NEED)}. ${is.text}`);
    if (settle || !films.rescuing) verdict.textContent = is.text;
    if (settle) films.show(start, is.safe);
  }

  // ---- The films -------------------------------------------------------------------------------------------

  const films = (() => {
    const storm = $('storm'), rescue = $('rescue'), FIRST = 10.5; // the ship's film begins at this second of the recording
    const small = matchMedia('(max-width: 760px)').matches;
    let sharp = !small && storm.canPlayType('video/mp4; codecs="av01.0.08M.10"') === 'probably';
    const file = name => `assets/${name}${small ? '-small' : sharp ? '.av1' : ''}.mp4`;
    const me = { rescuing: false, saved: false };
    let on = false, held = false, seen = true;

    const run = video => { const p = video.play(); if (p) p.catch(() => { }); };
    const wanted = () => on && !held && seen && !document.hidden;
    function pace() {
      const active = me.rescuing ? rescue : storm;
      for (const v of [storm, rescue]) if (v === active && wanted()) run(v); else v.pause();
    }

    me.begin = () => {
      if (on || still.matches || navigator.connection?.saveData) return;
      on = true;
      storm.src = file('storm'); storm.preload = 'auto';
      storm.addEventListener('playing', () => { storm.classList.add('on'); record.classList.add('moving'); hold.hidden = false; }, { once: true });
      storm.addEventListener('canplaythrough', () => { if (!rescue.src) { rescue.src = file('rescue'); rescue.preload = 'auto'; } }, { once: true });
      storm.addEventListener('loadedmetadata', () => { storm.currentTime = 2; }, { once: true });
      pace();
    };
    // Some browsers promise the sharper films and then fail on them. They get the usual ones.
    for (const video of [storm, rescue]) video.addEventListener('error', () => {
      if (!video.src.includes('.av1')) return;
      sharp = false;
      video.src = video.src.replace('.av1', '');
      pace();
    });
    me.time = () => me.rescuing ? FIRST + rescue.currentTime : storm.currentTime;

    me.show = (at, safe) => {
      if (safe) { land(at); return; }
      if (me.rescuing) leave();
      if (on) { storm.currentTime = at; pace(); }
    };

    /** The ship really comes down in the seconds that were chosen. */
    function land(at) {
      if (!rescue.src) { rescue.src = file('rescue'); rescue.preload = 'auto'; }
      me.rescuing = true; me.stage = 0;
      const go = () => {
        if (!me.rescuing) return;
        rescue.currentTime = still.matches || !on ? 8.3 : at - FIRST; // someone who wants no motion sees the landing as a picture
        rescue.classList.add('on');
        if (still.matches || !on) { me.saved = true; tellSaved(); } else pace();
      };
      if (rescue.readyState >= 1) go(); else rescue.addEventListener('loadedmetadata', go, { once: true });
    }
    function leave() {
      me.rescuing = false;
      rescue.classList.remove('on'); rescue.pause();
      label.textContent = record.classList.contains('safe') ? '12 calm seconds' : '12 seconds';
    }
    rescue.addEventListener('ended', () => {
      me.saved = true;
      // From now on nobody is waiting on the flats.
      const go = () => { storm.currentTime = 0; leave(); pace(); };
      if (!storm.src.includes('empty')) { storm.src = file('empty'); storm.addEventListener('loadeddata', go, { once: true }); storm.load(); } else go();
      tellSaved();
    });
    function tellSaved() {
      verdict.textContent = '6 people rescued. In the game, you have to go out and fetch the recording first. ';
      const a = document.createElement('a'); a.href = 'play/'; a.textContent = 'Play Tetherfall'; verdict.append(a);
    }

    hold.addEventListener('click', () => { held = !held; hold.classList.toggle('off', held); hold.querySelector('span').textContent = held ? 'Play' : 'Pause'; pace(); });
    new IntersectionObserver(list => { seen = list[0].isIntersecting; pace(); }, { threshold: .05 }).observe(view);
    document.addEventListener('visibilitychange', pace);
    still.addEventListener('change', () => { if (still.matches) { held = true; pace(); } });

    const steps = [[0, ''], [5.5, 'Down. Everyone runs for the ramp.'], [11.4, 'All six aboard. Here comes the salt.'], [13.2, 'Away, with the storm right behind them.']];
    function tick() {
      requestAnimationFrame(tick);
      if (!on || !seen) return;
      const t = me.time();
      head.style.left = `${Math.min(1, t / LENGTH) * 100}%`;
      if (!me.rescuing || !rescue.classList.contains('on')) return;
      const left = start + NEED - t;
      label.textContent = left > 0 ? left.toFixed(1) : '12 calm seconds';
      const s = steps.findLastIndex(x => rescue.currentTime >= x[0]);
      if (s > me.stage) { me.stage = s; verdict.textContent = steps[s][1]; }
    }
    requestAnimationFrame(tick);
    return me;
  })();

  // ---- Moving the window -----------------------------------------------------------------------------------

  let grip = null;
  function first() { if (!touched) { touched = true; pane.classList.remove('fresh'); } }
  graph.addEventListener('pointerdown', event => {
    if (event.button) return;
    const box = graph.getBoundingClientRect(), at = (event.clientX - box.left) / box.width * LENGTH;
    first();
    // Taking hold of the window drags it. Pressing beside it brings it there.
    grip = { id: event.pointerId, off: at >= start && at <= start + NEED ? at - start : NEED / 2, box, moved: false };
    graph.setPointerCapture(event.pointerId);
    pane.classList.add('held'); pane.focus({ preventScroll: true });
    if (at < start || at > start + NEED) { grip.moved = true; place(at - grip.off); }
  });
  graph.addEventListener('pointermove', event => {
    if (!grip || event.pointerId !== grip.id) return;
    grip.moved = true;
    place((event.clientX - grip.box.left) / grip.box.width * LENGTH - grip.off);
  });
  const drop = event => {
    if (!grip || event.pointerId !== grip.id) return;
    const moved = grip.moved; grip = null;
    pane.classList.remove('held');
    if (moved) place(start, true);
  };
  graph.addEventListener('pointerup', drop); graph.addEventListener('pointercancel', drop);

  let rest = 0;
  pane.addEventListener('keydown', event => {
    const by = { ArrowLeft: -.5, ArrowDown: -.5, ArrowRight: .5, ArrowUp: .5, PageDown: -2, PageUp: 2, Home: -99, End: 99 }[event.key];
    if (!by) return;
    event.preventDefault(); first();
    // Steps of half a second from wherever it is, even out of the place it snaps to.
    let to = start + by; if (start >= 10.5 && start <= 11 && Math.abs(by) === .5) to = by > 0 ? 11.5 : 10;
    place(to); clearTimeout(rest); rest = setTimeout(() => place(start, true), 600);
  });

  draw();
  pane.classList.add('fresh');
  place(2);
  addEventListener('resize', fitNames);
  document.fonts?.ready.then(fitNames);
  if (document.readyState === 'complete') films.begin(); else addEventListener('load', () => films.begin());

  // ---- The bar ---------------------------------------------------------------------------------------------

  new IntersectionObserver(list => $('bar').classList.toggle('on', !list[0].isIntersecting), { rootMargin: '-70px 0px 0px' }).observe($('top'));

  // ---- The tether ------------------------------------------------------------------------------------------
  // It hangs from picture to picture and pays out while the page is read, down to the green mark.

  (() => {
    const section = $('job'), svg = $('line'), rope = svg.querySelector('.rope'), shade = svg.querySelector('.shade'), hook = svg.querySelector('.hook'), goal = $('goal');
    const pictures = [...document.querySelectorAll('#steps figure')];
    let total = 0, marks = [], out = 0, busy = false, width = 0;

    function hang() {
      const box = section.getBoundingClientRect(), narrow = innerWidth <= 760;
      const at = (r, x, y) => ({ x: r.left - box.left + x, y: r.top - box.top + y });
      const rings = pictures.map((f, i) => { const r = f.getBoundingClientRect(); return narrow ? at(r, -22, 26) : i % 2 ? at(r, 0, r.height * .2) : at(r, r.width, r.height * .2); });
      const end = goal.getBoundingClientRect(), stop = at(end, end.width / 2, 2);
      const points = [narrow ? { x: rings[0].x, y: 0 } : { x: rings[0].x + (rings[1].x - rings[0].x) * .5, y: 0 }, ...rings, stop];
      let d = `M${points[0].x.toFixed(1)} ${points[0].y}`;
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i], dx = b.x - a.x, dy = b.y - a.y;
        // Slack: the line leaves an anchor downward and comes up to the next one from below.
        if (narrow || Math.abs(dx) < 8) d += `C${(a.x - (i % 2 ? 9 : -5)).toFixed(1)} ${(a.y + dy * .35).toFixed(1)} ${(b.x - (i % 2 ? 9 : -5)).toFixed(1)} ${(a.y + dy * .7).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
        else d += `C${(a.x + dx * .12).toFixed(1)} ${(a.y + dy * .62).toFixed(1)} ${(a.x + dx * .5).toFixed(1)} ${(b.y + Math.min(90, dy * .16)).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
      }
      rope.setAttribute('d', d); shade.setAttribute('d', d);
      total = rope.getTotalLength(); width = innerWidth;
      for (const p of [rope, shade]) p.style.strokeDasharray = `${total} ${total}`;
      // Where along the line each height is reached, so the end stays level with the reader.
      marks = []; let low = 0;
      for (let i = 0; i <= 160; i++) { const s = total * i / 160; low = Math.max(low, rope.getPointAtLength(s).y); marks.push({ s, y: low }); }
      svg.querySelectorAll('.ring').forEach(r => r.remove());
      for (const p of rings) for (const c of ['ring back', 'ring']) { const r = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); r.setAttribute('class', c); r.setAttribute('cx', p.x); r.setAttribute('cy', p.y); r.setAttribute('r', narrow ? 10 : 15); svg.insertBefore(r, c === 'ring' ? hook : shade); }
      pay();
    }
    function wanted() {
      if (still.matches) return total;
      const y = innerHeight * .66 - section.getBoundingClientRect().top;
      const i = marks.findIndex(m => m.y >= y);
      return i < 0 ? total : i === 0 ? 0 : marks[i - 1].s + (marks[i].s - marks[i - 1].s) * (y - marks[i - 1].y) / Math.max(.001, marks[i].y - marks[i - 1].y);
    }
    function pay() {
      for (const p of [rope, shade]) p.style.strokeDashoffset = total - out;
      const p = rope.getPointAtLength(out);
      hook.setAttribute('transform', `translate(${p.x.toFixed(1)} ${p.y.toFixed(1)})`);
      hook.style.visibility = out > 1 && out < total - 1 ? 'visible' : 'hidden';
    }
    function follow() {
      const to = wanted();
      out += (to - out) * (still.matches ? 1 : .16);
      if (Math.abs(to - out) < .5) out = to;
      pay();
      if (out !== to) requestAnimationFrame(follow); else busy = false;
    }
    const wake = () => { if (!busy) { busy = true; requestAnimationFrame(follow); } };
    addEventListener('scroll', wake, { passive: true });
    new ResizeObserver(() => { hang(); wake(); }).observe(section);
    hang(); wake();
  })();
})();
