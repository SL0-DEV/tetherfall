'use strict';
// Loads the game, unpacks it while it downloads, and looks after everything a browser can take away from it:
// the connection, the mouse, the full screen and the graphics chip.
(() => {
  if (window.TetherfallPage) return; // index.html fetches this file a second time when it seems lost
  const $ = id => document.getElementById(id);
  const root = document.documentElement, stage = $('stage'), canvas = $('game'), gate = $('gate');
  const status = $('status'), amount = $('amount'), line = $('line'), problem = $('problem'), keys = $('keys'), later = $('later');
  const MB = 1048576;
  let game = null, state = 'loading'; // loading, starting, ready, playing, broken

  const say = next => { state = next; root.dataset.state = next; };

  // ---- Files ---------------------------------------------------------------------------------------------
  // The host sends files exactly as they are stored, so the game is stored packed and unpacked here on the way in.

  const send = window.fetch.bind(window), pause = ms => new Promise(done => setTimeout(done, ms));
  const files = new Map(), world = new Map();
  let build = '', need = 0, have = 0;

  const typeOf = name => name.endsWith('.wasm') ? 'application/wasm' : name.endsWith('.js') ? 'text/javascript' : 'application/octet-stream';

  // Some connections die without a word: nothing comes, and nothing says that nothing will. So the page listens. When files are due and
  // none of them has moved for this many seconds, it lets go of them all and asks again. Requests with and without credentials never
  // share a connection, so changing from one to the other gets away from the dead one.
  const PATIENCE = 10, due = new Set();
  let quiet = 0, detour = false;
  const ask = (url, how) => send(url, { credentials: detour ? 'omit' : 'same-origin', ...how });
  setInterval(() => {
    quiet = due.size ? quiet + 1 : 0;
    if (quiet < PATIENCE) return;
    quiet = 0; detour = !detour;
    for (const request of due) request.abort(new Error('Nothing came'));
  }, 1000);

  /** The packed bytes of one file. When the connection drops, it carries on from the byte where it stopped. */
  function packed(file) {
    const url = `Build/${file.name.split('/').map(encodeURIComponent).join('/')}.gz?v=${build}`;
    let at = 0, skip = 0, tries = 0, reader = null, request = null;
    const connect = async () => {
      const answer = await ask(url, { signal: request.signal, headers: at ? { Range: `bytes=${at}-` } : {} });
      quiet = 0;
      if (!answer.ok) throw Object.assign(new Error(`${file.name} answered ${answer.status}`), { final: answer.status === 404 });
      skip = at && answer.status === 200 ? at : 0;
      reader = answer.body.getReader();
    };
    return new ReadableStream({
      async pull(out) {
        for (;;) {
          try {
            if (at >= file.packed) {
              reader?.read().catch(() => { }); // only the end mark is left, and nobody has to wait for that
              // The game begins as soon as its code is complete. It has to find its shaders ready.
              if (file.name === 'Web.wasm') await Promise.race([shaders, pause(9000)]);
              out.close();
              return;
            }
            if (!reader) request = new AbortController();
            due.add(request);
            if (!reader) await connect();
            const { done, value } = await reader.read();
            due.delete(request);
            if (done) throw new Error(`${file.name} ended early`);
            const part = skip ? value.subarray(Math.min(skip, value.length)) : value;
            skip -= value.length - part.length;
            if (!part.length) continue;
            at += part.length; tries = 0;
            arrived(file, part.length);
            out.enqueue(part);
            return;
          } catch (error) {
            due.delete(request);
            reader = null;
            if (error.final || ++tries > 6) {
              console.error(error);
              out.error(error);
              fail('download');
              return;
            }
            (state === 'loading' ? status : later).textContent = 'Connection lost, trying again';
            if (!request.signal.aborted) await pause(500 * tries * tries);
          }
        }
      },
      cancel(why) { return reader?.cancel(why); }
    });
  }

  const unpacked = file => new Response(packed(file).pipeThrough(new DecompressionStream('gzip')), {
    headers: { 'Content-Type': typeOf(file.name), 'Content-Length': String(file.raw) }
  });

  // The game asks for "Build/..." by name. Everything else goes through untouched.
  window.fetch = (input, init) => {
    const file = typeof input === 'string' && input.startsWith('Build/') ? files.get(input.slice(6)) : null;
    return file ? Promise.resolve(unpacked(file)) : send(input, init);
  };

  function arrived(file, bytes) {
    quiet = 0;
    file.have += bytes;
    if (!file.first) { waiting(); return; }
    have += bytes;
    if (state !== 'loading') return;
    const part = Math.min(1, have / need);
    status.textContent = 'Downloading the game';
    amount.textContent = `${Math.floor(have / MB)} of ${Math.ceil(need / MB)} MB`;
    line.style.setProperty('--at', part.toFixed(4));
    line.setAttribute('aria-valuenow', Math.floor(part * 100));
    if (part >= 1) { say('starting'); status.textContent = 'Starting the game'; amount.textContent = 'The first time takes longer'; }
  }

  // The three sites arrive after the title. If someone gets there first, say what the wait is for.
  let wanted = null;
  function waiting() {
    const list = wanted ? world.get(wanted) || [] : [];
    const all = list.reduce((sum, f) => sum + f.packed, 0), got = list.reduce((sum, f) => sum + f.have, 0);
    later.hidden = !(all > got);
    if (!later.hidden) later.textContent = `Downloading ${wanted}, ${Math.floor(got / MB)} of ${Math.ceil(all / MB)} MB`;
  }

  // ---- Shaders -------------------------------------------------------------------------------------------
  // A browser has to prepare each of the game's shader programs before it can draw with it, and stands still while it does: seven seconds
  // in all when a player comes for the first time. Chrome and Edge can also do that on the side and remember the result. So they get the
  // whole list (Tools/Web/shaders.mjs makes it) while the game downloads. Other browsers do it behind the words "Starting the game".

  let shaders = Promise.resolve(), others = null;

  /** Where the game's automatic picture quality will begin on this chip. The rule is the one in WebPicture.Guess. */
  function level(chip) {
    if (/swiftshader|llvmpipe|basic render|mali|adreno|powervr/i.test(chip)) return 2;
    if (/rtx|gtx [19]|radeon (rx|pro)|arc\(tm\) [ab]|quadro/i.test(chip)) return 0;
    if (/apple|iris|geforce| arc|780m|880m|890m|r9 200/i.test(chip)) return 1;
    return /intel|uhd|hd graphics|vega|radeon/i.test(chip) ? 2 : 1;
  }

  async function prepare() {
    if (!files.has('shaders.json') || !navigator.userAgentData?.brands.some(b => b.brand === 'Chromium')) return;
    const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
    const side = gl?.getExtension('KHR_parallel_shader_compile');
    if (!side) return;
    const { extensions, texts, programs } = await (await fetch('Build/shaders.json')).json();
    // The browser only recognises a program again when the same extensions are switched on, so exactly those the game uses.
    for (const name of extensions) gl.getExtension(name);
    const made = new Map();
    const shader = (kind, i) => {
      if (!made.has(i)) { const s = gl.createShader(kind); gl.shaderSource(s, texts[i]); gl.compileShader(s); made.set(i, s); }
      return made.get(i);
    };
    const link = ([, vertex, fragment, names]) => {
      const p = gl.createProgram();
      gl.attachShader(p, shader(gl.VERTEX_SHADER, vertex)); gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fragment));
      for (const [at, name] of names) gl.bindAttribLocation(p, at, name);
      gl.linkProgram(p);
      return p;
    };
    // Asking whether a program is done costs nothing. Asking for anything else would make the page wait for it.
    const all = async list => {
      const work = list.map(link);
      while (!gl.isContextLost() && work.some(p => !gl.getProgramParameter(p, side.COMPLETION_STATUS_KHR))) await pause(30);
    };
    const chip = gl.getExtension('WEBGL_debug_renderer_info'), mine = 1 << level(chip ? gl.getParameter(chip.UNMASKED_RENDERER_WEBGL) : '');
    others = () => all(programs.filter(p => !(p[0] & mine))).then(() => gl.getExtension('WEBGL_lose_context')?.loseContext());
    await all(programs.filter(p => p[0] & mine));
  }

  // ---- Start ---------------------------------------------------------------------------------------------

  async function script(name) {
    const code = await (await fetch(`Build/${name}`)).blob();
    return URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  }
  const run = src => new Promise((done, stop) => {
    const tag = document.createElement('script');
    tag.src = src; tag.onload = done; tag.onerror = () => stop(new Error('A script did not load'));
    document.head.append(tag);
  });

  function missing() {
    const test = document.createElement('canvas').getContext('webgl2');
    if (!test) return 'graphics';
    test.getExtension('WEBGL_lose_context')?.loseContext();
    return typeof WebAssembly !== 'object' || typeof DecompressionStream !== 'function' ? 'old' : '';
  }

  /** The list of files that make up the game. Always asked for afresh, so nobody gets half of an old build. */
  async function contents() {
    for (let tries = 0; tries < 5; tries++) {
      try {
        const answer = await ask('Build/build.json', { cache: 'no-cache', signal: AbortSignal.timeout(5000 + 3000 * tries) });
        if (answer.ok) return await answer.json();
      } catch (error) { console.warn(error.message); detour = !detour; }
      status.textContent = 'Connection lost, trying again';
      await pause(600 * (tries + 1));
    }
    return null;
  }

  async function load() {
    say('loading');
    const lack = missing();
    if (lack) { fail(lack); return; }
    try {
      const list = await contents();
      if (!list) { fail('download'); return; }
      build = list.build;
      const plain = url => url.replace(/^Build\//, '');
      const first = new Set([...list.first.map(plain), 'Web.loader.js', 'Web.framework.js', 'Web.wasm', 'shaders.json']);
      for (const f of list.files) {
        files.set(f.name, { ...f, have: 0, first: first.has(f.name) });
        if (first.has(f.name)) need += f.packed;
      }
      // Scene files are numbered in the order Title, Sift, Canopy, Narrows.
      ['Sift', 'Canopy', 'Narrows'].forEach((name, i) => world.set(name, list.later.map(plain).filter(n => n.endsWith(`level${i + 1}`) || n.startsWith(`sharedassets${i + 1}.`)).map(n => files.get(n))));

      const drawn = new Promise(done => window.addEventListener('tetherfall', event => { if (event.detail.what === 'drawn') done(); }));
      shaders = prepare().catch(error => console.warn('Shaders:', error.message));
      const [loader, framework] = await Promise.all([script('Web.loader.js'), script('Web.framework.js')]);
      await run(loader);
      game = await createUnityInstance(canvas, {
        primaryDataUrls: list.first, secondaryDataUrls: list.later,
        frameworkUrl: framework, codeUrl: 'Build/Web.wasm', streamingAssetsUrl: 'StreamingAssets',
        companyName: 'Tetherfall', productName: list.product, productVersion: list.version,
        autoSyncPersistentDataPath: true,
        fullscreenElementID: 'stage',
        showBanner: (text, kind) => { console[kind === 'error' ? 'error' : 'warn'](text); if (kind === 'error') fail('start'); },
        errorHandler: text => { if (/RuntimeError|abort\(|out of memory|memory access|unreachable/i.test(text)) { console.error(text); fail(/memory/i.test(text) ? 'memory' : 'stopped'); } return true; }
      }, () => { });
      await Promise.race([drawn, pause(20000)]); // the title is on the screen, and a click on Play is answered at once
      if (state === 'broken') return;
      tell('PageKeys', 0); // the buttons on this page work with the keyboard until the game begins
      say('ready');
      setTimeout(() => others?.().catch(() => { }), 3000); // for when the game picks a plainer picture later on
      gate.querySelector('.actions button:not([hidden])').focus({ preventScroll: true });
    } catch (error) {
      console.error(error);
      fail(navigator.onLine === false ? 'download' : 'start');
    }
  }

  const tell = (what, value) => game?.SendMessage('WebHost', what, value);

  function play(full) {
    if (state !== 'ready') return;
    say('playing');
    gate.inert = true;
    if (full) enter();
    tell('PageKeys', 1);
    canvas.focus({ preventScroll: true });
  }

  // ---- Full screen ---------------------------------------------------------------------------------------

  const filled = () => document.fullscreenElement || document.webkitFullscreenElement || null;
  const grow = stage.requestFullscreen || stage.webkitRequestFullscreen;
  const canFill = !!grow && (document.fullscreenEnabled || document.webkitFullscreenEnabled);

  async function enter() {
    if (!canFill || filled()) return;
    try {
      await grow.call(stage, { navigationUI: 'hide' });
      // Where the browser allows it, Esc pauses the game instead of throwing the player out of the full screen. Holding Esc still leaves.
      await navigator.keyboard?.lock?.(['Escape']);
    } catch (error) { console.warn('Full screen:', error.message); }
  }
  function leave() { (document.exitFullscreen || document.webkitExitFullscreen).call(document); }
  const toggle = () => filled() ? leave() : enter();

  window.TetherfallPage = { fullscreen: toggle };

  function screenChanged() {
    const on = !!filled();
    root.classList.toggle('filled', on);
    for (const b of document.querySelectorAll('[data-full]')) b.querySelector('span').textContent = on ? 'Leave full screen' : 'Full screen';
    if (!on) navigator.keyboard?.unlock?.();
    if (state === 'playing' && !keys.open) canvas.focus({ preventScroll: true });
  }
  document.addEventListener('fullscreenchange', screenChanged);
  document.addEventListener('webkitfullscreenchange', screenChanged);

  // ---- Trouble -------------------------------------------------------------------------------------------

  const troubles = {
    graphics: ['This browser can’t draw the game', 'Tetherfall needs WebGL 2. Switch on graphics acceleration in the browser’s settings, or open this page in a current version of Chrome, Edge, Firefox or Safari.'],
    old: ['This browser is too old for the game', 'Update it, or open this page in a current version of Chrome, Edge, Firefox or Safari.'],
    download: ['The download stopped', 'The game could not be fetched. Check your connection and try again. What has already arrived is kept.'],
    start: ['The game did not start', 'Try again. If it happens twice, open this page in a current version of Chrome or Edge on a computer.'],
    memory: ['The browser ran out of memory', 'Close a few other tabs and try again. Your expedition is saved.'],
    chip: ['The browser took the graphics chip away', 'This happens when a computer wakes up or changes its graphics chip. Load the game again: your expedition is saved.'],
    stopped: ['The game stopped', 'Load it again: your expedition is saved at the last safe place.']
  };
  function fail(kind) {
    if (state === 'broken') return;
    say('broken');
    if (document.pointerLockElement) document.exitPointerLock();
    gate.inert = true;
    problem.querySelector('h2').textContent = troubles[kind][0];
    problem.querySelector('p').textContent = troubles[kind][1];
    problem.hidden = false;
    $('again').focus();
  }
  canvas.addEventListener('webglcontextlost', () => fail('chip'));
  // Right after Esc a browser keeps the mouse to itself for a second. The game asks again until it gets it, so a refusal is no error.
  window.addEventListener('unhandledrejection', event => { if (/pointer lock|not focused/i.test(event.reason?.message)) event.preventDefault(); });
  $('again').addEventListener('click', () => location.reload());

  // ---- Page ----------------------------------------------------------------------------------------------

  $('play-full').hidden = !canFill;
  $('play-full').addEventListener('click', () => play(true));
  $('play-here').addEventListener('click', () => play(false));
  if (!canFill) { $('play-here').className = 'button'; $('play-here').textContent = 'Play'; }
  for (const b of document.querySelectorAll('[data-full]')) { b.hidden = !canFill; b.addEventListener('click', toggle); }

  const list = $('key-list').cloneNode(true);
  list.removeAttribute('id');
  keys.querySelector('form').after(list);
  $('show-keys').addEventListener('click', () => { if (state === 'playing') tell('PageKeys', 0); keys.showModal(); });
  keys.addEventListener('close', () => { if (state === 'playing') { tell('PageKeys', 1); canvas.focus({ preventScroll: true }); } });
  keys.addEventListener('click', event => { if (event.target === keys) keys.close(); });

  stage.addEventListener('contextmenu', event => event.preventDefault());
  // The side buttons of a mouse would leave the page in the middle of a jump.
  for (const kind of ['mousedown', 'mouseup']) stage.addEventListener(kind, event => { if (event.button > 2) event.preventDefault(); });

  window.addEventListener('tetherfall', event => {
    const { what, detail } = event.detail;
    if (what === 'loading') { wanted = detail; waiting(); }
    if (what === 'scene') { wanted = null; later.hidden = true; document.title = detail === 'Title' ? 'Play Tetherfall' : `${detail} | Tetherfall`; }
  });

  // A phone has no mouse to steer with, so it is asked first, before it spends its data.
  const phone = matchMedia('(hover: none) and (pointer: coarse)').matches;
  if (phone) {
    say('phone');
    $('load-anyway').addEventListener('click', load);
  } else load();
})();
