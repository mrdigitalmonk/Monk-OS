/* MONK OS Matrix code rain — both viewport corners, code-language characters only.
   Subtle cinematic atmosphere: muted green / dim cyan, FPS-capped, paused when
   hidden or scrolled past hero+terminal, reduced on mobile, off for reduced-motion. */
(function () {
  "use strict";
  var reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var left = document.getElementById("matrixLeft");
  var right = document.getElementById("matrixRight");
  if (!left || !right || reduced) return;

  var CHARS = "01<>{}[]();:=+-*/_#$&|!?abcdefXYZ";
  var mobile = window.innerWidth < 760;
  var FPS = mobile ? 18 : 26;
  var streams = [];

  function setup(canvas, seed) {
    var w = mobile ? 52 : 110;
    canvas.width = w;
    canvas.height = window.innerHeight;
    var cols = Math.max(3, Math.floor(w / (mobile ? 13 : 15)));
    var arr = [];
    for (var i = 0; i < cols; i++) {
      arr.push({
        x: 6 + i * (mobile ? 13 : 15),
        y: Math.random() * canvas.height,
        speed: 0.6 + Math.random() * 1.7,
        len: 12 + Math.floor(Math.random() * 22),
        hue: Math.random() < 0.78 ? "green" : "cyan",
        phase: seed + i * 1.37
      });
    }
    return { canvas: canvas, ctx: canvas.getContext("2d"), cols: arr };
  }

  var panels = [setup(left, 0), setup(right, 40)];
  var resizeT = null;
  window.addEventListener("resize", function () {
    clearTimeout(resizeT);
    resizeT = setTimeout(function () {
      mobile = window.innerWidth < 760;
      panels = [setup(left, 0), setup(right, 40)];
    }, 200);
  }, { passive: true });

  var running = true, last = 0, frame = 0;
  document.addEventListener("visibilitychange", function () { running = !document.hidden; });

  /* Fade out after hero + boot terminal sections */
  function scrollFade() {
    var limit = window.innerHeight * 3.4;
    var y = window.scrollY || 0;
    var op = y < limit ? 0.95 : Math.max(0.38, 0.95 - (y - limit) / 900);
    left.style.opacity = op.toFixed(2);
    right.style.opacity = op.toFixed(2);
    return true;
  }
  var visible = scrollFade();
  window.addEventListener("scroll", function () { visible = scrollFade(); }, { passive: true });

  function drawPanel(p) {
    var ctx = p.ctx, h = p.canvas.height;
    ctx.clearRect(0, 0, p.canvas.width, h);
    ctx.font = (mobile ? 11 : 13) + "px ui-monospace,Menlo,Consolas,monospace";
    ctx.textBaseline = "top";
    for (var i = 0; i < p.cols.length; i++) {
      var c = p.cols[i];
      for (var j = 0; j < c.len; j++) {
        var yy = c.y - j * 16;
        if (yy < -16 || yy > h) continue;
        var ch = CHARS[Math.floor(Math.abs(Math.sin(frame * 0.11 + c.phase + j * 2.3)) * CHARS.length) % CHARS.length];
        var fade = 1 - j / c.len;
        if (j === 0) {
          ctx.shadowBlur = 8; ctx.shadowColor = c.hue === "green" ? "#2BE07A" : "#00D9F5";
          ctx.fillStyle = c.hue === "green" ? "rgba(220,255,232,1)" : "rgba(210,250,255,1)";
        } else if (c.hue === "green") { ctx.shadowBlur = 0;
          ctx.fillStyle = "rgba(43,224,122," + (0.92 * fade).toFixed(3) + ")";
        } else {
          ctx.fillStyle = "rgba(0,217,245," + (0.8 * fade).toFixed(3) + ")";
        }
        ctx.fillText(ch, c.x, yy);
      }
      c.y += c.speed * 2.2;
      if (c.y - c.len * 16 > h) {
        c.y = -20 - Math.random() * 160;
        c.speed = 0.6 + Math.random() * 1.7;
        c.len = 12 + Math.floor(Math.random() * 22);
      }
    }
  }

  function loop(ts) {
    requestAnimationFrame(loop);
    if (!running || !visible) return;
    if (ts - last < 1000 / FPS) return;
    last = ts; frame++;
    drawPanel(panels[0]);
    drawPanel(panels[1]);
  }
  requestAnimationFrame(loop);
})();
