/* MONK OS SoundManager — WebAudio synth, no audio files, no sound before interaction. */
(function () {
  "use strict";
  var ctx = null, master = null, lastPlay = {};
  var enabled = true, volume = 0.6;
  try {
    var s = localStorage.getItem("monkSound");
    if (s !== null) enabled = s === "1";
    var v = parseFloat(localStorage.getItem("monkVolume"));
    if (!isNaN(v)) volume = Math.min(1, Math.max(0, v));
  } catch (e) { /* storage unavailable */ }

  function ensureCtx() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return true; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = volume * 0.5;
    master.connect(ctx.destination);
    return true;
  }

  function tone(freq, dur, type, gain, delay, slideTo) {
    var t = ctx.currentTime + (delay || 0);
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type || "sine";
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain || 0.18, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  var sounds = {
    click: function () { tone(880, 0.09, "sine", 0.14, 0, 660); },
    nav: function () { tone(520, 0.12, "triangle", 0.14, 0, 780); },
    hover: function () { tone(1200, 0.05, "sine", 0.04); },
    menu: function () { tone(440, 0.1, "triangle", 0.12); tone(660, 0.12, "triangle", 0.12, 0.07); },
    transition: function () { tone(300, 0.35, "sine", 0.12, 0, 900); },
    success: function () { tone(660, 0.14, "sine", 0.16); tone(880, 0.16, "sine", 0.16, 0.1); tone(1320, 0.24, "sine", 0.14, 0.2); },
    logo: function () { tone(392, 0.22, "triangle", 0.12); tone(784, 0.3, "sine", 0.12, 0.09); },
    terminal: function () { tone(988, 0.07, "square", 0.045); tone(1319, 0.09, "square", 0.04, 0.08); },
    boot: function () {
      tone(110, 0.7, "sawtooth", 0.045, 0, 220);
      tone(440, 0.4, "triangle", 0.12, 0.15, 660);
      tone(988, 0.07, "square", 0.04, 0.45);
    },
    ready: function () {
      tone(784, 0.16, "sine", 0.16);
      tone(1175, 0.22, "sine", 0.15, 0.12);
      tone(1568, 0.34, "sine", 0.12, 0.26);
    },
    launch: function () {
      tone(196, 0.5, "sawtooth", 0.05, 0, 392);
      tone(392, 0.5, "triangle", 0.14, 0.08, 784);
      tone(784, 0.4, "sine", 0.16, 0.22, 1175);
      tone(1568, 0.35, "sine", 0.1, 0.4);
    }
  };

  function play(name) {
    if (!enabled || !sounds[name]) return;
    var now = Date.now();
    if (lastPlay[name] && now - lastPlay[name] < 90) return; // throttle, no overlap spam
    lastPlay[name] = now;
    if (!ensureCtx()) return;
    try { sounds[name](); } catch (e) { /* ignore audio errors */ }
  }

  function persist() {
    try {
      localStorage.setItem("monkSound", enabled ? "1" : "0");
      localStorage.setItem("monkVolume", String(volume));
    } catch (e) { /* ignore */ }
  }

  window.MonkSound = {
    play: play,
    toggle: function () {
      enabled = !enabled; persist();
      if (enabled) play("success");
      return enabled;
    },
    setVolume: function (v) {
      volume = Math.min(1, Math.max(0, Number(v) || 0));
      if (master) master.gain.value = volume * 0.5;
      persist();
      return volume;
    },
    get enabled() { return enabled; },
    get volume() { return volume; }
  };
})();
