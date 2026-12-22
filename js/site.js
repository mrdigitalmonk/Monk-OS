/* MONK OS site interactions: nav, sound wiring, launch, preview, explore filter, reveal. */
(function () {
  "use strict";
  var $ = function (s, c) { return (c || document).querySelector(s); };
  var $$ = function (s, c) { return Array.prototype.slice.call((c || document).querySelectorAll(s)); };
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  function sound(name) { if (window.MonkSound) window.MonkSound.play(name); }

  /* Year */
  var year = $("#year");
  if (year) year.textContent = String(new Date().getFullYear());

  /* Nav active state */
  var path = window.location.pathname;
  $$(".nav-tabs a[data-nav]").forEach(function (a) {
    var isHome = !/explore\.html$/.test(path);
    a.classList.toggle("active", a.dataset.nav === "home" && isHome);
    a.addEventListener("click", function () { sound("nav"); });
  });

  /* Sound toggle + volume */
  var toggle = $("#soundToggle"), vol = $("#vol");
  function syncSoundUI() {
    if (!window.MonkSound) return;
    if (toggle) {
      toggle.textContent = window.MonkSound.enabled ? "SOUND ON" : "SOUND OFF";
      toggle.setAttribute("aria-pressed", String(window.MonkSound.enabled));
    }
    if (vol) vol.value = String(Math.round(window.MonkSound.volume * 100));
  }
  if (toggle) toggle.addEventListener("click", function () {
    if (window.MonkSound) window.MonkSound.toggle();
    syncSoundUI();
  });
  if (vol) vol.addEventListener("input", function () {
    if (window.MonkSound) window.MonkSound.setVolume(Number(vol.value) / 100);
  });
  syncSoundUI();

  /* Launch buttons (guarded: emulator.js may load after / be absent) */
  function launch(e) {
    if (e) e.preventDefault();
    sound("launch");
    if (window.MonkOS && typeof window.MonkOS.launch === "function") {
      window.MonkOS.launch();
    } else {
      // Emulator not ready yet: retry briefly, then fall back to preview section / home.
      var tries = 0;
      var iv = setInterval(function () {
        tries++;
        if (window.MonkOS && typeof window.MonkOS.launch === "function") {
          clearInterval(iv); window.MonkOS.launch();
        } else if (tries > 20) {
          clearInterval(iv);
          var p = $("#boot-terminal");
          if (p) p.scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
          else window.location.href = "/#boot-terminal";
        }
      }, 250);
    }
  }
  $$(".js-launch").forEach(function (el) { el.addEventListener("click", launch); });

  $$(".logo-lockup").forEach(function (el) {
    el.addEventListener("click", function () { sound("logo"); });
  });
  /* BOOT TERMINAL = real entry point: scroll there AND boot the OS */
  function goBootTerminal(e) {
    var sec = $("#boot-terminal");
    if (!sec) return; /* other pages: follow href to /#boot-terminal */
    if (e) e.preventDefault();
    sound("terminal");
    sec.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    setTimeout(function () { if (window.__monkBootPreview) window.__monkBootPreview(); }, reduced ? 60 : 650);
  }
  $$(".js-boot-terminal").forEach(function (el) {
    el.addEventListener("click", goBootTerminal);
  });
  /* Arriving via /#boot-terminal from another page also boots */
  if (window.location.hash === "#boot-terminal" && $("#boot-terminal")) {
    setTimeout(function () { if (window.__monkBootPreview) window.__monkBootPreview(); }, 900);
  }

  /* Generic click sound (hover sound intentionally off by default) */
  $$(".btn, .chip, .frame-ctl button").forEach(function (el) {
    el.addEventListener("click", function () {
      if (!el.classList.contains("js-launch")) sound("click");
    });
  });

  /* Magnetic buttons — desktop pointer only */
  if (!reduced && window.matchMedia && window.matchMedia("(hover:hover) and (pointer:fine)").matches) {
    $$(".magnetic").forEach(function (el) {
      el.addEventListener("pointermove", function (e) {
        var r = el.getBoundingClientRect();
        var x = (e.clientX - r.left - r.width / 2) * 0.18;
        var y = (e.clientY - r.top - r.height / 2) * 0.28;
        el.style.transform = "translate(" + x.toFixed(1) + "px," + y.toFixed(1) + "px)";
      });
      el.addEventListener("pointerleave", function () { el.style.transform = ""; });
    });
  }

  /* Scroll reveal */
  var revealEls = $$(".reveal");
  if (reduced || !("IntersectionObserver" in window)) {
    revealEls.forEach(function (el) { el.classList.add("in"); });
  } else {
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
      });
    }, { threshold: 0.12 });
    revealEls.forEach(function (el) { io.observe(el); });
  }

  /* Live preview controls */
  var previewBox = $("#previewBox");
  if (previewBox) {
    var booted = false;
    window.__monkBootPreview = function bootPreview() {
      if (window.MonkOS && window.MonkOS.isRunning && window.MonkOS.isRunning()) {
        /* Already running: reuse the same instance, never reboot */
        if (window.MonkOS.bootTerminal) window.MonkOS.bootTerminal(previewBox);
        booted = true;
        return;
      }
      sound("boot");
      if (window.MonkOS && typeof window.MonkOS.bootTerminal === "function") {
        booted = true;
        window.MonkOS.bootTerminal(previewBox);
      } else if (window.MonkOS && typeof window.MonkOS.preview === "function") {
        booted = true;
        window.MonkOS.preview(previewBox);
      } else {
        var idle = $("#previewIdle");
        if (idle) {
          var note = document.createElement("p");
          note.style.color = "var(--silver)";
          note.textContent = "Emulator is still loading — try again in a moment, or use OPEN FULL BOOT TERMINAL.";
          idle.appendChild(note);
        }
      }
    }
    var bootBtn = $("#previewBoot");
    if (bootBtn) bootBtn.addEventListener("click", function(){ window.__monkBootPreview(); });

    var fsBtn = $("#previewFullscreen");
    if (fsBtn) fsBtn.addEventListener("click", function () {
      sound("menu");
      if (document.fullscreenElement) { document.exitFullscreen(); }
      else if (previewBox.requestFullscreen) { previewBox.requestFullscreen(); }
    });

    var muteBtn = $("#previewMute");
    if (muteBtn) muteBtn.addEventListener("click", function () {
      if (window.MonkSound) window.MonkSound.toggle();
      syncSoundUI();
      muteBtn.textContent = window.MonkSound && window.MonkSound.enabled ? "🔊 Sound" : "🔇 Muted";
    });

    var replayBtn = $("#previewReplay");
    if (replayBtn) replayBtn.addEventListener("click", function () {
      sound("transition");
      if (window.MonkOS && typeof window.MonkOS.stop === "function") {
        try { window.MonkOS.stop(); } catch (e) { /* ignore */ }
      }
      booted = false;
      // Small delay so the emulator can tear down before rebooting.
      setTimeout(function(){ window.__monkBootPreview(); }, 350);
    });
  }


  /* Boot status pill — reflects REAL emulator state via monkos:status */
  var statusEl = $("#bootStatus"), statusText = $("#bootStatusText");
  var enterFull = $("#enterFullBtn");
  document.addEventListener("monkos:status", function (ev) {
    var d = ev.detail || {};
    if (statusEl && statusText) {
      statusText.textContent = d.label || "STANDBY — NOT BOOTED";
      statusEl.dataset.state =
        (d.phase === "online" || d.phase === "busybox-ready") ? "ready" :
        d.phase === "error" ? "error" :
        d.phase === "idle" ? "idle" : "busy";
    }
    if (enterFull) enterFull.hidden = !(d.running && d.mode === "preview");
  });
  if (enterFull) enterFull.addEventListener("click", function () {
    sound("launch");
    if (window.MonkOS && window.MonkOS.enter) window.MonkOS.enter();
  });
  document.addEventListener("monkos:stopped", function () {
    if (enterFull) enterFull.hidden = true;
  });

  /* Visible glitch bursts — heading, monk artwork, launch buttons */
  if (!reduced) {
    var glitchTargets = $$(".glitch, .glitch-art, .glitch-btn, .btn-boot");
    (function glitchLoop() {
      setTimeout(function () {
        if (!document.hidden && glitchTargets.length) {
          var el = glitchTargets[Math.floor(Math.random() * glitchTargets.length)];
          el.classList.remove("glitching");
          void el.offsetWidth;
          el.classList.add("glitching");
          setTimeout(function () { el.classList.remove("glitching"); }, 360);
        }
        glitchLoop();
      }, 2600 + Math.random() * 3200);
    })();
  }

  /* Monk artwork parallax tilt */
  var monkArt = $("#monkArt"), monkStage = $("#monkStage");
  if (monkArt && monkStage && !reduced &&
      window.matchMedia && window.matchMedia("(hover:hover) and (pointer:fine)").matches) {
    monkStage.addEventListener("pointermove", function (e) {
      var r = monkStage.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width - 0.5;
      var y = (e.clientY - r.top) / r.height - 0.5;
      monkArt.style.setProperty("--ry", (x * 10).toFixed(2) + "deg");
      monkArt.style.setProperty("--rx", (-y * 8).toFixed(2) + "deg");
    });
    monkStage.addEventListener("pointerleave", function () {
      monkArt.style.setProperty("--ry", "0deg");
      monkArt.style.setProperty("--rx", "0deg");
    });
  }

  /* Boot terminal visual simulation (labelled; replaced by real output on boot) */
  var simEl = $("#simLines");
  if (simEl) {
    var SIM = [
      ['<span class="dim">[    0.000000]</span> Linux version 6.8.0 (monk-os) <span class="cy">#1 SMP</span>', 420],
      ['<span class="dim">[    0.184213]</span> Memory: 240MB available', 260],
      ['<span class="dim">[    0.512884]</span> Serial: 8250/16550 driver initialized', 300],
      ['<span class="dim">[    0.903117]</span> Mounting virtual file system <span class="vi">[ OK ]</span>', 340],
      ['<span class="dim">[    1.204311]</span> Run /init as init process', 380],
      ['', 200],
      ['<span class="cy">Welcome to MONK OS</span> — A Digital Monk Creation', 460],
      ['monk-os:~# uname -a', 520],
      ['Linux monk-os 6.8.0 i686 GNU/Linux', 420],
      ['monk-os:~# ls /', 460],
      ['bin  dev  etc  proc  root  sys  usr', 420],
      ['monk-os:~# echo "your world. your system. your control."', 560],
      ['your world. your system. your control.', 900]
    ];
    var simIdx = 0, simTimer = null, simVisible = true;
    function simStep() {
      if (document.hidden || !simVisible) { simTimer = setTimeout(simStep, 700); return; }
      if (simIdx >= SIM.length) {
        simTimer = setTimeout(function () { simEl.innerHTML = ""; simIdx = 0; simStep(); }, 2600);
        return;
      }
      var line = SIM[simIdx++];
      simEl.innerHTML += (simIdx > 1 ? "\n" : "") + line[0];
      simTimer = setTimeout(simStep, reduced ? 60 : line[1]);
    }
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (en) { simVisible = en[0].isIntersecting; }, { threshold: 0.08 })
        .observe(simEl);
    }
    simStep();
  }

  /* Explore search + category filter */
  var grid = $("#exploreGrid");
  if (grid) {
    var search = $("#exploreSearch");
    var chips = $$(".chip[data-filter]");
    var cards = $$(".app-card", grid);
    var empty = $("#exploreEmpty");
    var activeCat = "ALL";
    function applyFilter() {
      var q = search ? search.value.trim().toLowerCase() : "";
      var shown = 0;
      cards.forEach(function (card) {
        var okCat = activeCat === "ALL" || card.dataset.cat === activeCat;
        var okQ = !q || (card.dataset.search || "").indexOf(q) !== -1;
        var show = okCat && okQ;
        card.classList.toggle("hidden-card", !show);
        if (show) { shown++; card.classList.add("in"); }
      });
      if (empty) empty.style.display = shown === 0 ? "block" : "none";
    }
    if (search) search.addEventListener("input", applyFilter);
    chips.forEach(function (chip) {
      chip.addEventListener("click", function () {
        chips.forEach(function (c) { c.classList.remove("active"); });
        chip.classList.add("active");
        activeCat = chip.dataset.filter;
        sound("menu");
        applyFilter();
      });
    });
    applyFilter();
  }
})();
