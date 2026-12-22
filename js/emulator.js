/*
 * MONK OS — real Linux emulator module.
 *
 * Boots an actual Linux kernel (Buildroot bzImage, kernel 6.8 + BusyBox)
 * inside the v86 x86 emulator (WebAssembly). Nothing here is simulated:
 * the VGA screen shows the guest's real boot output and the terminal pane
 * is wired to the guest's real serial console (ttyS0).
 *
 * Public API:
 *   window.MonkOS.launch()            -> Promise<boolean> full-screen overlay boot
 *   window.MonkOS.preview(container)  -> Promise<boolean> inline boot in a container
 *   window.MonkOS.stop()              -> destroy whichever instance is running
 *
 * Only one instance runs at a time. libv86.js is lazy-loaded on the first
 * launch/preview call, never on page load.
 *
 * Third-party components (loaded from CDN at runtime, not bundled):
 *   v86 emulator — BSD-2-Clause, https://github.com/copy/v86
 *   SeaBIOS / VGA BIOS — LGPL, via the v86 repository
 *   Buildroot Linux image — GPL-2.0 (Linux kernel) + BusyBox (GPL-2.0)
 */
(function () {
  'use strict';

  var ASSETS = {
    lib: 'https://cdn.jsdelivr.net/npm/v86@0.5.472/build/libv86.js',
    wasm: 'https://cdn.jsdelivr.net/npm/v86@0.5.472/build/v86.wasm',
    bios: 'https://cdn.jsdelivr.net/gh/copy/v86@master/bios/seabios.bin',
    vgaBios: 'https://cdn.jsdelivr.net/gh/copy/v86@master/bios/vgabios.bin',
    images: [
      {
        id: 'primary',
        label: 'Linux 6.8 + BusyBox',
        sizeLabel: '10 MB',
        url: 'https://static.simonwillison.net/static/cors-allow/2026/buildroot-bzimage68.bin'
      },
      {
        id: 'fallback',
        label: 'Linux (older Buildroot) + BusyBox',
        sizeLabel: '5 MB',
        url: 'https://huggingface.co/datasets/affinityjeff96/v86-disk-images/resolve/main/buildroot-bzimage.bin'
      }
    ]
  };

  /* Verified against the official v86 serial example for this image:
   * no console=ttyS0, so the kernel still prints to VGA while the
   * BusyBox shell prompt appears on the serial console. */
  var KERNEL_CMDLINE = 'tsc=reliable mitigations=off random.trust_cpu=on';
  var BOOT_TIMEOUT_MS = 90000;
  var BOOT_HARD_CAP_MS = 300000;
  var LIB_LOAD_TIMEOUT_MS = 30000;
  var TERMINAL_MAX_CHARS = 60000;

  var COMMAND_CHIPS = [
    'uname -a',
    'ls /',
    'echo hello from MONK OS',
    'ps',
    'cat /proc/cpuinfo',
    'help'
  ];

  /* ---------------- state ---------------- */

  var libPromise = null;

  /* Self-contained styling: pages that load emulator.js without linking
   * css/emulator.css (e.g. index/explore) still get a styled overlay and
   * preview. The stylesheet path is derived from this script's own URL. */
  (function ensureStylesheet() {
    try {
      if (document.querySelector('link[href$="css/emulator.css"]')) return;
      var script = document.currentScript;
      var href = 'css/emulator.css';
      if (script && script.src) {
        href = script.src.replace(/js\/emulator\.js(?:\?.*)?$/, 'css/emulator.css');
      }
      var link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      document.head.appendChild(link);
    } catch (e) { /* page-provided CSS may still cover us */ }
  })();

  var state = {
    mode: null,            // 'overlay' | 'preview' | null
    root: null,            // .monk-emu element
    host: null,            // preview container element (preview mode)
    hostSaved: null,       // host's original child nodes, restored on stop
    els: null,             // cached element refs
    emulator: null,        // v86 instance
    generation: 0,         // bumped on every boot/destroy; stale events ignored
    imageIndex: 0,
    autoFellBack: false,
    sawSerialOutput: false,
    shellReady: false,
    sentLoginUser: false,
    sentLoginPassword: false,
    sentConsoleEnter: false,
    commandQueue: [],
    bootTimer: null,
    bootStartedAt: 0,
    powerShownAt: 0,
    decoder: null,
    ansiState: 0,          // 0 normal, 1 saw ESC, 2 in CSI, 3 in OSC
    tail: '',              // last chunk of cleaned serial text, for prompt detection
    lastProgressFile: null,
    prevBodyOverflow: null,
    prevFocus: null,
    muted: false,
    phase: 'idle'   // idle|initializing|loading-kernel|starting|busybox-ready|online|error
  };

  /* ---------------- small helpers ---------------- */

  function $(root, selector) { return root.querySelector(selector); }

  function isMobileClass() {
    try {
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true;
    } catch (e) { /* ignore */ }
    return Math.min(window.innerWidth || 1024, window.innerHeight || 768) < 700;
  }

  function prefersReducedMotion() {
    try {
      return !!(window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    } catch (e) { return false; }
  }

  function formatMB(bytes) {
    if (!bytes && bytes !== 0) return '';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function emit(name, detail) {
    try {
      document.dispatchEvent(new CustomEvent('monkos:' + name, { detail: detail || {} }));
    } catch (e) { /* CustomEvent unsupported — non-fatal */ }
  }

  var PHASE_LABELS = {
    'idle': 'STANDBY — NOT BOOTED',
    'initializing': 'INITIALIZING',
    'loading-kernel': 'LOADING KERNEL',
    'starting': 'STARTING SYSTEM',
    'busybox-ready': 'BUSYBOX READY',
    'online': 'SYSTEM ONLINE',
    'error': 'BOOT ERROR'
  };
  function setPhase(phase) {
    state.phase = phase;
    emit('status', { phase: phase, label: PHASE_LABELS[phase] || phase,
                     mode: state.mode, running: !!state.emulator,
                     shellReady: state.shellReady });
  }
  function playSound(name) {
    try { if (window.MonkSound) window.MonkSound.play(name); } catch (e) {}
  }

  function playLaunchSound() {
    try {
      if (window.MonkSound && typeof window.MonkSound.play === 'function') {
        window.MonkSound.play('launch');
      }
    } catch (e) { /* sound is optional, never block boot */ }
  }

  function soundAvailable() {
    return !!(window.MonkSound &&
      (typeof window.MonkSound.toggleMute === 'function' ||
       typeof window.MonkSound.toggle === 'function' ||
       typeof window.MonkSound.setMuted === 'function'));
  }

  /* ---------------- lazy libv86 loading ---------------- */

  function loadLib() {
    if (window.V86 || window.V86Starter) return Promise.resolve();
    if (libPromise) return libPromise;

    libPromise = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        libPromise = null;
        reject(new Error('Emulator library download timed out.'));
      }, LIB_LOAD_TIMEOUT_MS);

      script.src = ASSETS.lib;
      script.async = true;
      script.onload = function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (window.V86 || window.V86Starter) resolve();
        else {
          libPromise = null;
          reject(new Error('Emulator library loaded but V86 was not found.'));
        }
      };
      script.onerror = function () {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        libPromise = null;
        reject(new Error('Could not download the emulator library. Check your connection.'));
      };
      document.head.appendChild(script);
    });
    return libPromise;
  }

  /* ---------------- UI construction ---------------- */

  var EMBLEM_SVG =
    '<svg class="monk-emu__emblem-svg" viewBox="0 0 120 120" aria-hidden="true" focusable="false">' +
      '<circle cx="60" cy="60" r="52" fill="none" stroke="currentColor" stroke-width="2.5" opacity="0.9"/>' +
      '<circle cx="60" cy="60" r="43" fill="none" stroke="currentColor" stroke-width="1" opacity="0.45"/>' +
      '<path d="M38 82 V42 L60 66 L82 42 V82" fill="none" stroke="currentColor" ' +
        'stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<circle cx="60" cy="30" r="3.5" fill="currentColor"/>' +
    '</svg>';

  function buildUI(mode) {
    var root = document.createElement('div');
    root.className = 'monk-emu monk-emu--' + mode;
    if (mode === 'overlay') {
      root.setAttribute('role', 'dialog');
      root.setAttribute('aria-modal', 'true');
      root.setAttribute('aria-label', 'MONK OS Linux emulator');
    }

    var chips = COMMAND_CHIPS.map(function (cmd) {
      return '<button type="button" class="monk-emu__chip" data-cmd="' +
        cmd.replace(/"/g, '&quot;') + '">' + cmd + '</button>';
    }).join('');

    root.innerHTML =
      '<div class="monk-emu__stage">' +
        '<div class="monk-emu__main">' +
          '<section class="monk-emu__screen-wrap" aria-label="Virtual machine display">' +
            /* v86 screen_container: first child is the text-mode div,
               second is the graphics canvas. Keep exactly these two. */
            '<div class="monk-emu__screen" tabindex="0" ' +
                 'aria-label="Linux virtual display. Click, then type to use the guest keyboard.">' +
              '<div class="monk-emu__text"></div>' +
              '<canvas class="monk-emu__canvas"></canvas>' +
            '</div>' +
            '<p class="monk-emu__hint">Real Linux booting on a virtual x86 PC. ' +
              'Click the display for guest keyboard, or use the serial shell.</p>' +
          '</section>' +
          '<section class="monk-emu__term" aria-label="Serial shell">' +
            '<header class="monk-emu__term-head">' +
              '<span class="monk-emu__term-title">Serial shell · ttyS0 · BusyBox</span>' +
              '<button type="button" class="monk-emu__term-clear">Clear</button>' +
            '</header>' +
            '<pre class="monk-emu__term-out" aria-label="Serial console output"></pre>' +
            '<div class="monk-emu__chips" role="group" aria-label="Quick commands">' + chips + '</div>' +
            '<form class="monk-emu__input-row" autocomplete="off">' +
              '<span class="monk-emu__prompt" aria-hidden="true">&gt;</span>' +
              '<input class="monk-emu__input" type="text" enterkeyhint="send" ' +
                'placeholder="Type a shell command, press Enter" ' +
                'aria-label="Shell command" autocapitalize="none" autocorrect="off" spellcheck="false">' +
              '<button type="submit" class="monk-emu__send">Run</button>' +
              '<button type="button" class="monk-emu__ctrlc" title="Send Ctrl+C">Ctrl+C</button>' +
            '</form>' +
          '</section>' +
        '</div>' +
        '<div class="monk-emu__controls">' +
          '<span class="monk-emu__status"><span class="monk-emu__dot"></span>' +
            '<span class="monk-emu__status-text" role="status" aria-live="polite">Starting…</span></span>' +
          '<span class="monk-emu__controls-spacer"></span>' +
          '<button type="button" class="monk-emu__btn" data-act="terminal" aria-pressed="true">Terminal</button>' +
          '<button type="button" class="monk-emu__btn" data-act="sound">Sound: On</button>' +
          '<button type="button" class="monk-emu__btn" data-act="fullscreen">Fullscreen</button>' +
          '<button type="button" class="monk-emu__btn" data-act="restart">Restart</button>' +
          '<button type="button" class="monk-emu__btn monk-emu__btn--danger" data-act="stop">' +
            (mode === 'overlay' ? 'Power Off' : 'Stop') + '</button>' +
        '</div>' +
      '</div>' +
      '<div class="monk-emu__power">' +
        '<div class="monk-emu__emblem">' + EMBLEM_SVG + '</div>' +
        '<p class="monk-emu__power-name">MONK&nbsp;OS</p>' +
        '<p class="monk-emu__power-sub">Powering on a real Linux machine in your browser</p>' +
        '<div class="monk-emu__progress" hidden>' +
          '<div class="monk-emu__progress-track"><div class="monk-emu__progress-bar"></div></div>' +
          '<p class="monk-emu__progress-text" aria-hidden="true"></p>' +
        '</div>' +
      '</div>' +
      '<div class="monk-emu__error" hidden>' +
        '<div class="monk-emu__error-card" role="alertdialog" aria-labelledby="monk-emu-error-title">' +
          '<h2 id="monk-emu-error-title">Linux did not boot</h2>' +
          '<p class="monk-emu__error-msg"></p>' +
          '<div class="monk-emu__error-actions">' +
            '<button type="button" class="monk-emu__btn monk-emu__btn--primary" data-act="retry">Retry</button>' +
            '<button type="button" class="monk-emu__btn" data-act="home">' +
              (mode === 'overlay' ? 'Return Home' : 'Close Preview') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    return root;
  }

  function cacheEls(root) {
    return {
      stage: $(root, '.monk-emu__stage'),
      main: $(root, '.monk-emu__main'),
      screen: $(root, '.monk-emu__screen'),
      term: $(root, '.monk-emu__term'),
      termOut: $(root, '.monk-emu__term-out'),
      input: $(root, '.monk-emu__input'),
      form: $(root, '.monk-emu__input-row'),
      statusText: $(root, '.monk-emu__status-text'),
      dot: $(root, '.monk-emu__dot'),
      power: $(root, '.monk-emu__power'),
      powerSub: $(root, '.monk-emu__power-sub'),
      progress: $(root, '.monk-emu__progress'),
      progressBar: $(root, '.monk-emu__progress-bar'),
      progressText: $(root, '.monk-emu__progress-text'),
      error: $(root, '.monk-emu__error'),
      errorMsg: $(root, '.monk-emu__error-msg'),
      retryBtn: $(root, '[data-act="retry"]'),
      soundBtn: $(root, '[data-act="sound"]'),
      terminalBtn: $(root, '[data-act="terminal"]')
    };
  }

  /* ---------------- status / terminal helpers ---------------- */

  function setStatus(text, kind) {
    if (!state.els) return;
    state.els.statusText.textContent = text;
    state.els.dot.className = 'monk-emu__dot' + (kind ? ' monk-emu__dot--' + kind : '');
    if (state.root) state.root.setAttribute('data-monk-state', kind || '');
  }

  function termWrite(text) {
    var out = state.els && state.els.termOut;
    if (!out || !text) return;
    var nearBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 60;
    var next = out.textContent + text;
    if (next.length > TERMINAL_MAX_CHARS) next = next.slice(next.length - TERMINAL_MAX_CHARS);
    out.textContent = next;
    if (nearBottom) out.scrollTop = out.scrollHeight;
  }

  function termSystemLine(text) {
    termWrite('\n[MONK OS] ' + text + '\n');
  }

  /* Strip ANSI/VT escape sequences and stray control bytes from serial
   * output so the <pre> pane shows clean text. Stateful across bytes. */
  function cleanSerialChar(ch) {
    var code = ch.charCodeAt(0);
    if (state.ansiState === 1) {           // just saw ESC
      state.ansiState = (ch === '[') ? 2 : (ch === ']') ? 3 : 0;
      return '';
    }
    if (state.ansiState === 2) {           // CSI ... final byte @-~
      if (code >= 0x40 && code <= 0x7e) state.ansiState = 0;
      return '';
    }
    if (state.ansiState === 3) {           // OSC ... BEL or ST
      if (code === 0x07) state.ansiState = 0;
      else if (code === 0x1b) state.ansiState = 1;
      return '';
    }
    if (code === 0x1b) { state.ansiState = 1; return ''; }
    if (ch === '\r' || code === 0x07 || code === 0x00) return '';
    if (code === 0x08) {                   // backspace
      var out = state.els && state.els.termOut;
      if (out && out.textContent.length) {
        out.textContent = out.textContent.slice(0, -1);
      }
      return '';
    }
    if (code < 0x20 && ch !== '\n' && ch !== '\t') return '';
    return ch;
  }

  /* ---------------- serial input ---------------- */

  function sendRaw(text) {
    var emu = state.emulator;
    if (!emu) return false;
    try {
      if (typeof emu.serial0_send === 'function') { emu.serial0_send(text); return true; }
      if (typeof emu.keyboard_send_text === 'function') { emu.keyboard_send_text(text); return true; }
    } catch (e) { /* guest not ready */ }
    return false;
  }

  function sendCommand(cmd) {
    cmd = String(cmd || '').trim();
    if (!cmd) return;
    if (!state.emulator) return;
    if (!state.shellReady) {
      state.commandQueue.push(cmd);
      termSystemLine('Queued "' + cmd + '" — it will run at the shell prompt.');
      return;
    }
    sendRaw(cmd + '\n');
  }

  function flushQueue() {
    if (!state.shellReady || !state.commandQueue.length) return;
    var queued = state.commandQueue.splice(0, state.commandQueue.length);
    queued.forEach(function (cmd, i) {
      setTimeout(function () {
        if (state.emulator && state.shellReady) sendRaw(cmd + '\n');
      }, i * 350);
    });
  }

  function markShellReady() {
    if (state.shellReady) return;
    state.shellReady = true;
    setPhase('busybox-ready');
    playSound('ready');
    setStatus('BUSYBOX READY — shell is live', 'running');
    setTimeout(function () {
      if (state.shellReady && state.emulator) {
        setPhase('online');
        setStatus('SYSTEM ONLINE — BusyBox shell ready', 'running');
      }
    }, 900);
    emit('running', { mode: state.mode, image: ASSETS.images[state.imageIndex].id });
    flushQueue();
  }

  /* Watch the cleaned serial tail for the moments that matter:
   * a login prompt, a password prompt, "press Enter", or a shell prompt. */
  function inspectSerialTail() {
    var tail = state.tail;
    if (!state.sentConsoleEnter && /press Enter to activate this console/i.test(tail)) {
      state.sentConsoleEnter = true;
      sendRaw('\n');
      return;
    }
    if (!state.sentLoginUser && /(^|\n)[^\n]*login:\s*$/.test(tail)) {
      state.sentLoginUser = true;
      termSystemLine('Login prompt detected — signing in as root (no password on this image).');
      sendRaw('root\n');
      return;
    }
    if (state.sentLoginUser && !state.sentLoginPassword && /[Pp]assword:\s*$/.test(tail)) {
      state.sentLoginPassword = true;
      sendRaw('\n');
      return;
    }
    if (/(^|\n)[^\n]*[#%]\s$/.test(tail) || /(^|\n)[^\n]*\$\s$/.test(tail) ||
        /BusyBox v[\d.]+/.test(tail) && /[#%]\s*$/.test(tail)) {
      markShellReady();
    }
  }

  function onSerialByte(byte) {
    var text;
    if (state.decoder) {
      try { text = state.decoder.decode(new Uint8Array([byte & 0xff]), { stream: true }); }
      catch (e) { text = String.fromCharCode(byte & 0xff); }
    } else {
      text = String.fromCharCode(byte & 0xff);
    }
    if (!text) return;

    if (!state.sawSerialOutput) {
      state.sawSerialOutput = true;
      clearBootTimer();
      setPhase('starting');
      setStatus('STARTING SYSTEM — kernel output live', 'booting');
      hidePowerScreen();
    }

    var cleaned = '';
    for (var i = 0; i < text.length; i++) cleaned += cleanSerialChar(text[i]);
    if (!cleaned) return;
    termWrite(cleaned);
    state.tail = (state.tail + cleaned).slice(-600);
    inspectSerialTail();
  }

  /* ---------------- power screen / progress ---------------- */

  function hidePowerScreen() {
    var els = state.els;
    if (!els || els.power.classList.contains('monk-emu__power--done')) return;
    var minShow = prefersReducedMotion() ? 0 : 900;
    var wait = Math.max(0, minShow - (Date.now() - state.powerShownAt));
    setTimeout(function () {
      if (!state.els || state.els !== els) return;
      els.power.classList.add('monk-emu__power--done');
      if (state.mode === 'overlay' && els.screen) {
        try { els.screen.focus({ preventScroll: true }); } catch (e) { els.screen.focus(); }
      }
    }, wait);
  }

  function classifyFile(name) {
    name = String(name || '').toLowerCase();
    if (name.indexOf('seabios') !== -1 || name.indexOf('vgabios') !== -1) return 'BIOS';
    if (name.indexOf('wasm') !== -1) return 'emulator core';
    if (name.indexOf('bzimage') !== -1 || name.indexOf('.bin') !== -1) return 'Linux image';
    return 'file';
  }

  function onDownloadProgress(e) {
    if (!state.els || !e) return;
    var kind = classifyFile(e.file_name);
    var els = state.els;
    els.progress.hidden = false;
    if (state.phase !== 'loading-kernel') setPhase('loading-kernel');
    setStatus('LOADING KERNEL — downloading ' + kind + '…', 'downloading');

    if (state.lastProgressFile !== e.file_name) {
      state.lastProgressFile = e.file_name;
      els.progressBar.style.width = '0%';
      els.progressBar.classList.remove('monk-emu__progress-bar--indeterminate');
    }

    if (e.lengthComputable && e.total > 0) {
      /* Real bytes from the network — the only percentages ever shown. */
      var pct = Math.min(100, Math.round((e.loaded / e.total) * 100));
      els.progressBar.style.width = pct + '%';
      els.progressText.textContent =
        'Downloading ' + kind + ' — ' + formatMB(e.loaded) + ' of ' + formatMB(e.total) +
        ' (' + pct + '%)';
    } else {
      els.progressBar.classList.add('monk-emu__progress-bar--indeterminate');
      els.progressText.textContent =
        'Downloading ' + kind + (e.loaded ? ' — ' + formatMB(e.loaded) + ' so far' : '…');
    }
    els.powerSub.textContent = 'Downloading ' + kind + ' — first boot only, then cached by your browser.';
    armBootTimer(true);
  }

  /* ---------------- boot timeout / errors ---------------- */

  function clearBootTimer() {
    if (state.bootTimer) { clearTimeout(state.bootTimer); state.bootTimer = null; }
  }

  /* 90s with no serial boot output means a hung boot. While download
   * progress is still arriving the deadline slides (slow networks are
   * not a hang), capped at 5 minutes total. */
  function armBootTimer(fromProgress) {
    if (state.sawSerialOutput) return;
    clearBootTimer();
    var elapsed = Date.now() - state.bootStartedAt;
    var delay = BOOT_TIMEOUT_MS;
    if (fromProgress) delay = Math.min(BOOT_TIMEOUT_MS, BOOT_HARD_CAP_MS - elapsed);
    if (delay <= 0) { onBootTimeout(); return; }
    state.bootTimer = setTimeout(onBootTimeout, delay);
  }

  function onBootTimeout() {
    if (state.sawSerialOutput || !state.root) return;
    showError(
      'No boot output arrived within 90 seconds. Your connection may be slow, ' +
      'or this device may be struggling with the virtual machine.' +
      (state.imageIndex === 0
        ? ' Try the smaller fallback image (5 MB) instead.'
        : ' Try again, ideally on a desktop with a faster connection.')
    );
  }

  function showError(message) {
    clearBootTimer();
    setPhase('error');
    setStatus('Error — Linux did not boot', 'error');
    if (!state.els) return;
    state.els.power.classList.add('monk-emu__power--done');
    state.els.errorMsg.textContent = message;
    state.els.retryBtn.textContent = state.imageIndex === 0
      ? 'Retry with fallback image (5 MB)'
      : 'Retry';
    state.els.error.hidden = false;
    emit('error', { mode: state.mode, message: message });
    try { state.els.retryBtn.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
  }

  function hideError() {
    if (state.els) state.els.error.hidden = true;
  }

  function onDownloadError(e) {
    var kind = classifyFile(e && e.file_name);
    if (kind === 'Linux image' && state.imageIndex === 0 && !state.autoFellBack) {
      state.autoFellBack = true;
      termSystemLine('Primary Linux image failed to download — switching to the fallback image automatically.');
      boot(1);
      return;
    }
    showError(
      'The ' + kind + ' could not be downloaded. Check your connection and try again.' +
      (state.imageIndex === 0 ? ' The fallback image is smaller (5 MB).' : '')
    );
  }

  /* ---------------- emulator lifecycle ---------------- */

  function destroyEmulator() {
    state.generation++;
    clearBootTimer();
    var emu = state.emulator;
    state.emulator = null;
    if (!emu) return;
    try { if (typeof emu.stop === 'function') emu.stop(); } catch (e) { /* ignore */ }
    try { if (typeof emu.destroy === 'function') emu.destroy(); } catch (e) { /* ignore */ }
  }

  function resetBootFlags() {
    state.sawSerialOutput = false;
    state.shellReady = false;
    state.sentLoginUser = false;
    state.sentLoginPassword = false;
    state.sentConsoleEnter = false;
    state.tail = '';
    state.ansiState = 0;
    state.lastProgressFile = null;
    state.bootStartedAt = Date.now();
    try { state.decoder = new TextDecoder('utf-8'); } catch (e) { state.decoder = null; }
  }

  function boot(imageIndex) {
    destroyEmulator();
    hideError();
    state.imageIndex = imageIndex;
    resetBootFlags();

    var els = state.els;
    var image = ASSETS.images[imageIndex];
    els.power.classList.remove('monk-emu__power--done');
    state.powerShownAt = Date.now();
    els.progress.hidden = true;
    els.progressBar.style.width = '0%';
    els.powerSub.textContent =
      'Downloading ' + image.label + ' (' + image.sizeLabel + ') — first boot only.';
    setPhase('initializing');
    playSound('boot');
    setStatus('INITIALIZING — preparing virtual machine…', 'downloading');
    termSystemLine('Booting ' + image.label + ' · RAM ' +
      (isMobileClass() ? '64 MB' : '128 MB') + ' · image ' + image.sizeLabel + '.');

    var bootToken = state.generation;
    return loadLib().then(function () {
      if (!state.root || bootToken !== state.generation) return false; // stopped/superseded
      var V86Ctor = window.V86 || window.V86Starter;
      var gen = ++state.generation;
      var emu;
      try {
        emu = new V86Ctor({
          wasm_path: ASSETS.wasm,
          memory_size: (isMobileClass() ? 64 : 128) * 1024 * 1024,
          vga_memory_size: 8 * 1024 * 1024,
          screen_container: els.screen,
          bios: { url: ASSETS.bios },
          vga_bios: { url: ASSETS.vgaBios },
          bzimage: { url: image.url },
          filesystem: {},
          cmdline: KERNEL_CMDLINE,
          autostart: true
        });
      } catch (err) {
        showError('The emulator could not start on this device/browser. ' +
          'A desktop browser with WebAssembly enabled works best.');
        return false;
      }
      state.emulator = emu;

      function guard(fn) {
        return function (arg) {
          if (gen !== state.generation || state.emulator !== emu) return;
          fn(arg);
        };
      }

      if (typeof emu.add_listener === 'function') {
        emu.add_listener('download-progress', guard(onDownloadProgress));
        emu.add_listener('download-error', guard(onDownloadError));
        emu.add_listener('serial0-output-byte', guard(onSerialByte));
        emu.add_listener('emulator-ready', guard(function () {
          setPhase('starting');
          setStatus('STARTING SYSTEM — machine powered on', 'booting');
          if (state.els) {
            state.els.progress.hidden = true;
            state.els.powerSub.textContent = 'Machine is on — Linux is booting.';
          }
          hidePowerScreen();
          armBootTimer(false);
        }));
        emu.add_listener('emulator-stopped', guard(function () {
          if (!state.shellReady) return;
          state.shellReady = false;
          setStatus('Machine stopped', 'error');
        }));
      }

      armBootTimer(false);
      emit('booting', { mode: state.mode, image: image.id });
      return true;
    }).catch(function (err) {
      if (!state.root) return false;
      showError((err && err.message) ? err.message :
        'The emulator library could not be loaded. Check your connection and retry.');
      return false;
    });
  }

  function restart() {
    if (!state.root) return;
    hideError();
    var emu = state.emulator;
    if (emu && typeof emu.restart === 'function') {
      resetBootFlags();
      if (state.els) state.els.termOut.textContent = '';
      termSystemLine('Restarting the machine…');
      setPhase('starting'); playSound('boot');
      setStatus('STARTING SYSTEM — rebooting…', 'booting');
      try {
        emu.restart();
        armBootTimer(false);
        return;
      } catch (e) { /* fall through to full recreate */ }
    }
    if (state.els) state.els.termOut.textContent = '';
    boot(state.imageIndex);
  }

  /* ---------------- controls wiring ---------------- */

  function wireControls(root) {
    var els = state.els;

    root.addEventListener('click', function (ev) {
      var chip = ev.target.closest ? ev.target.closest('.monk-emu__chip') : null;
      if (chip) { sendCommand(chip.getAttribute('data-cmd')); return; }

      var btn = ev.target.closest ? ev.target.closest('[data-act]') : null;
      if (!btn) return;
      var act = btn.getAttribute('data-act');

      if (act === 'stop' || act === 'home') { stop(); }
      else if (act === 'restart') { restart(); }
      else if (act === 'retry') {
        boot(state.imageIndex === 0 ? 1 : 0);
      }
      else if (act === 'terminal') {
        var hidden = els.term.classList.toggle('monk-emu__term--hidden');
        btn.setAttribute('aria-pressed', String(!hidden));
        els.main.classList.toggle('monk-emu__main--no-term', hidden);
      }
      else if (act === 'fullscreen') {
        try {
          if (document.fullscreenElement) document.exitFullscreen();
          else if (root.requestFullscreen) root.requestFullscreen();
        } catch (e) { /* fullscreen is best-effort */ }
      }
      else if (act === 'sound') {
        if (!soundAvailable()) return;
        try {
          /* MonkSound.toggle() returns the new *enabled* state. */
          if (typeof window.MonkSound.toggle === 'function') window.MonkSound.toggle();
          else if (typeof window.MonkSound.toggleMute === 'function') window.MonkSound.toggleMute();
          else { state.muted = !state.muted; window.MonkSound.setMuted(state.muted); }
          if (typeof window.MonkSound.enabled === 'boolean') {
            state.muted = !window.MonkSound.enabled;
          } else if (typeof window.MonkSound.isMuted === 'function') {
            state.muted = !!window.MonkSound.isMuted();
          }
        } catch (e) { /* ignore */ }
        btn.textContent = state.muted ? 'Sound: Off' : 'Sound: On';
        btn.setAttribute('aria-pressed', String(state.muted));
      }
    });

    $(root, '.monk-emu__term-clear').addEventListener('click', function () {
      els.termOut.textContent = '';
    });

    $(root, '.monk-emu__ctrlc').addEventListener('click', function () {
      sendRaw('\x03');
      els.input.focus();
    });

    els.form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var cmd = els.input.value;
      els.input.value = '';
      if (cmd.trim()) sendCommand(cmd);
      else sendRaw('\n');
      els.input.focus();
    });

    /* Keep guest-keyboard capture and form typing separate: v86 listens
     * on the document, so stop key events from the input/chips leaking
     * into the guest as raw keystrokes. */
    ['keydown', 'keyup', 'keypress'].forEach(function (type) {
      els.input.addEventListener(type, function (ev) { ev.stopPropagation(); });
    });

    if (!soundAvailable()) {
      els.soundBtn.disabled = true;
      els.soundBtn.title = 'Sound is not available on this page';
      els.soundBtn.textContent = 'Sound: —';
    } else if (typeof window.MonkSound.enabled === 'boolean') {
      state.muted = !window.MonkSound.enabled;
      els.soundBtn.textContent = state.muted ? 'Sound: Off' : 'Sound: On';
      els.soundBtn.setAttribute('aria-pressed', String(state.muted));
    }
  }

  /* ---------------- public API ---------------- */

  function start(mode, host) {
    stop();                                   // one instance at a time
    state.mode = mode;
    state.host = host || null;
    state.imageIndex = 0;
    state.autoFellBack = false;
    state.commandQueue = [];
    state.prevFocus = document.activeElement;

    var root = buildUI(mode);
    state.root = root;
    state.els = cacheEls(root);
    wireControls(root);

    if (mode === 'overlay') {
      document.body.appendChild(root);
      state.prevBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      requestAnimationFrame(function () { root.classList.add('monk-emu--in'); });
    } else {
      /* Preserve the host's original children (idle panel, boot button…)
       * as live nodes so stop() can restore them with listeners intact. */
      state.hostSaved = Array.prototype.slice.call(host.childNodes);
      state.hostSaved.forEach(function (node) { host.removeChild(node); });
      host.appendChild(root);
      root.classList.add('monk-emu--in');
    }

    return boot(0);
  }

  function launch() {
    playLaunchSound();
    return start('overlay', null);
  }

  function preview(containerEl) {
    if (!containerEl || containerEl.nodeType !== 1) {
      return Promise.resolve(false);
    }
    return start('preview', containerEl);
  }

  function stop() {
    if (!state.root && !state.emulator) return;
    var mode = state.mode;
    destroyEmulator();

    try {
      if (document.fullscreenElement && state.root &&
          document.fullscreenElement === state.root) {
        document.exitFullscreen();
      }
    } catch (e) { /* ignore */ }

    if (state.root && state.root.parentNode) {
      state.root.parentNode.removeChild(state.root);
    }
    if (mode === 'preview' && state.host && state.hostSaved) {
      var host = state.host;
      state.hostSaved.forEach(function (node) { host.appendChild(node); });
    }
    state.hostSaved = null;
    if (state.prevBodyOverflow !== null && mode === 'overlay') {
      document.body.style.overflow = state.prevBodyOverflow;
    }

    var prevFocus = state.prevFocus;
    state.mode = null;
    state.root = null;
    state.host = null;
    state.els = null;
    state.shellReady = false;
    state.sawSerialOutput = false;
    state.commandQueue = [];
    state.prevBodyOverflow = null;
    state.prevFocus = null;

    if (prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
      try { prevFocus.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
    }
    state.phase = 'idle';
    emit('status', { phase: 'idle', label: PHASE_LABELS.idle, mode: null, running: false, shellReady: false });
    emit('stopped', { mode: mode });
  }

  /* Move the SAME running instance between inline terminal and
   * full-screen overlay without rebooting. The v86 screen node is
   * re-parented; the guest keeps running. */
  function promote() {
    if (!state.root || state.mode !== 'preview') return false;
    var host = state.host, saved = state.hostSaved;
    document.body.appendChild(state.root);
    state.root.className = 'monk-emu monk-emu--overlay monk-emu--in';
    state.root.setAttribute('role', 'dialog');
    state.root.setAttribute('aria-modal', 'true');
    state.mode = 'overlay';
    state.prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    var stopBtn = state.root.querySelector('[data-act="stop"]');
    if (stopBtn) stopBtn.textContent = 'Power Off';
    /* restore idle panel into the page terminal frame */
    if (host && saved) saved.forEach(function (n) { host.appendChild(n); });
    state.hostSaved = null;
    emit('status', { phase: state.phase, label: PHASE_LABELS[state.phase],
                     mode: state.mode, running: true, shellReady: state.shellReady });
    return true;
  }

  function demote(containerEl) {
    if (!state.root || state.mode !== 'overlay' || !containerEl) return false;
    state.host = containerEl;
    state.hostSaved = Array.prototype.slice.call(containerEl.childNodes);
    state.hostSaved.forEach(function (n) { containerEl.removeChild(n); });
    containerEl.appendChild(state.root);
    state.root.className = 'monk-emu monk-emu--preview monk-emu--in';
    state.root.removeAttribute('role');
    state.root.removeAttribute('aria-modal');
    state.mode = 'preview';
    if (state.prevBodyOverflow !== null) document.body.style.overflow = state.prevBodyOverflow;
    state.prevBodyOverflow = null;
    var stopBtn = state.root.querySelector('[data-act="stop"]');
    if (stopBtn) stopBtn.textContent = 'Stop';
    emit('status', { phase: state.phase, label: PHASE_LABELS[state.phase],
                     mode: state.mode, running: true, shellReady: state.shellReady });
    return true;
  }

  /* ENTER MONK OS: reuse running instance if any, else boot overlay. */
  function enter() {
    playLaunchSound();
    if (state.root && state.mode === 'preview') { promote(); return Promise.resolve(true); }
    if (state.root && state.mode === 'overlay') return Promise.resolve(true);
    return start('overlay', null);
  }

  /* BOOT TERMINAL: boot inline; reuse if already running anywhere. */
  function bootTerminal(containerEl) {
    if (state.root && state.mode === 'preview') return Promise.resolve(true);
    if (state.root && state.mode === 'overlay') { demote(containerEl); return Promise.resolve(true); }
    return preview(containerEl);
  }

  window.MonkOS = {
    launch: enter,
    enter: enter,
    preview: preview,
    bootTerminal: bootTerminal,
    promote: promote,
    demote: demote,
    stop: stop,
    restart: restart,
    isRunning: function () { return !!state.root; },
    phase: function () { return state.phase; },
    shellReady: function () { return state.shellReady; }
  };
})();
