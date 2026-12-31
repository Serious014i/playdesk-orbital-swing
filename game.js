(function () {
  "use strict";

  var canvas = document.getElementById("gameCanvas");
  var ctx = canvas.getContext("2d");

  var scoreVal = document.getElementById("scoreVal");
  var bestVal = document.getElementById("bestVal");
  var comboPill = document.getElementById("comboPill");
  var comboVal = document.getElementById("comboVal");
  var zoneBadge = document.getElementById("zoneBadge");
  var muteBtn = document.getElementById("muteBtn");
  var startOverlay = document.getElementById("startOverlay");
  var overOverlay = document.getElementById("overOverlay");
  var playBtn = document.getElementById("playBtn");
  var retryBtn = document.getElementById("retryBtn");
  var reviveBtn = document.getElementById("reviveBtn");
  var finalScore = document.getElementById("finalScore");
  var finalBest = document.getElementById("finalBest");
  var finalDist = document.getElementById("finalDist");

  var THUMB_MODE = window.location.search.indexOf("thumb=1") !== -1;

  var ZONES = [
    { name: "NEBULA", minDist: 0, bg1: "#06091a", bg2: "#101b3d", accent: "#38bdf8", anchor: "#67e8f9" },
    { name: "PULSAR", minDist: 450, bg1: "#0d0720", bg2: "#22104a", accent: "#c084fc", anchor: "#f0abfc" },
    { name: "MAGNETAR", minDist: 1000, bg1: "#05191f", bg2: "#0d3540", accent: "#2dd4bf", anchor: "#5eead4" },
    { name: "SUPERNOVA", minDist: 1700, bg1: "#1b0910", bg2: "#3c1320", accent: "#fb7185", anchor: "#fda4af" },
    { name: "SINGULARITY", minDist: 2600, bg1: "#08080f", bg2: "#1b1433", accent: "#facc15", anchor: "#fde047" }
  ];

  var STORAGE_KEY = "orbital_swing_best_v1";
  var bestScore = 0;
  try {
    bestScore = parseInt(window.localStorage.getItem(STORAGE_KEY) || "0", 10) || 0;
  } catch (e) {
    bestScore = 0;
  }
  bestVal.textContent = String(bestScore);

  /* Web Audio Synthesizer */
  var audioCtx = null;
  var muted = false;

  function ensureAudio() {
    if (muted) return null;
    if (!audioCtx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(function () {});
    }
    return audioCtx;
  }

  function playTone(freq, dur, type, vol, slideTo) {
    var ac = ensureAudio();
    if (!ac) return;
    var t = ac.currentTime;
    var osc = ac.createOscillator();
    var gain = ac.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, t);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    gain.gain.setValueAtTime(vol || 0.12, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  function sfxLatch() {
    playTone(320, 0.11, "triangle", 0.14, 520);
  }
  function sfxRelease(boost) {
    if (boost) {
      playTone(440, 0.18, "sawtooth", 0.11, 880);
      playTone(660, 0.22, "sine", 0.1, 1100);
    } else {
      playTone(380, 0.1, "sine", 0.08, 260);
    }
  }
  function sfxOrb(combo) {
    var base = 520 + Math.min(combo, 10) * 55;
    playTone(base, 0.14, "sine", 0.13, base * 1.35);
  }
  function sfxCrash() {
    playTone(180, 0.35, "sawtooth", 0.18, 42);
    playTone(110, 0.4, "square", 0.12, 34);
  }

  muteBtn.addEventListener("click", function () {
    muted = !muted;
    muteBtn.textContent = muted ? "SFX OFF" : "SFX ON";
  });

  /* Logical coordinate space (world height = 600 units) */
  var WORLD_H = 600;
  var viewW = 1280;
  var viewH = 720;
  var scale = 1;
  var worldW = 1066;

  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    viewW = canvas.clientWidth || window.innerWidth || 1280;
    viewH = canvas.clientHeight || window.innerHeight || 720;
    canvas.width = Math.floor(viewW * dpr);
    canvas.height = Math.floor(viewH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    scale = viewH / WORLD_H;
    worldW = viewW / scale;
  }
  window.addEventListener("resize", resize);
  resize();

  /* Game state */
  var state = "start"; /* start | playing | over */
  var holding = false;
  var player = null;
  var tether = null;
  var anchors = [];
  var orbs = [];
  var hazards = [];
  var particles = [];
  var rings = [];
  var stars = [];
  var trail = [];
  var camX = 0;
  var nextGenX = 0;
  var score = 0;
  var distM = 0;
  var combo = 1;
  var comboTimer = 0;
  var shake = 0;
  var revivedOnce = false;
  var runsPlayed = 0;
  var zoneIdx = 0;

  for (var s = 0; s < 110; s++) {
    stars.push({
      x: Math.random() * 2400,
      y: Math.random() * WORLD_H,
      r: 0.7 + Math.random() * 1.9,
      p: 0.12 + Math.random() * 0.45,
      a: 0.25 + Math.random() * 0.65
    });
  }

  function currentZone() {
    for (var i = ZONES.length - 1; i >= 0; i--) {
      if (distM >= ZONES[i].minDist) return i;
    }
    return 0;
  }

  function spawnParticles(x, y, color, count, speed) {
    for (var i = 0; i < count; i++) {
      var ang = Math.random() * Math.PI * 2;
      var spd = (0.3 + Math.random() * 0.7) * speed;
      particles.push({
        x: x,
        y: y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        r: 2 + Math.random() * 3.5,
        color: color
      });
    }
  }

  function spawnRing(x, y, color, maxR) {
    rings.push({ x: x, y: y, r: 8, maxR: maxR || 70, life: 0.4, maxLife: 0.4, color: color });
  }

  function generateSegment() {
    var spacing = 225 + Math.random() * 55;
    var ax = nextGenX;
    var ay = 125 + Math.random() * 155;
    anchors.push({ x: ax, y: ay, r: 14, pulse: Math.random() * Math.PI * 2, used: false });

    /* Arc of starlight orbs beneath the anchor */
    var arcR = 135 + Math.random() * 45;
    var orbCount = 3 + Math.floor(Math.random() * 2);
    for (var i = 0; i < orbCount; i++) {
      var t = -0.55 + (i / (orbCount - 1)) * 1.1;
      orbs.push({
        x: ax + Math.sin(t) * arcR,
        y: Math.min(WORLD_H - 65, ay + Math.cos(t) * arcR),
        r: 9,
        taken: false,
        phase: Math.random() * Math.PI * 2
      });
    }

    /* Hazards after 160m */
    if (ax > 900) {
      var difficulty = Math.min(1, (ax - 900) / 8000);
      if (Math.random() < 0.38 + difficulty * 0.32) {
        var isAsteroid = Math.random() < 0.65;
        if (isAsteroid) {
          var hy = Math.random() < 0.5 ? ay + 220 + Math.random() * 70 : 65 + Math.random() * 55;
          hy = Math.max(55, Math.min(WORLD_H - 55, hy));
          hazards.push({
            type: "asteroid",
            x: ax + spacing * 0.5,
            y: hy,
            r: 20 + Math.random() * 14,
            rot: Math.random() * Math.PI * 2,
            vrot: (Math.random() - 0.5) * 2.2,
            verts: makeRockVerts(8)
          });
        } else {
          /* Pulsing laser barrier at bottom or top */
          var fromBottom = Math.random() < 0.6;
          hazards.push({
            type: "laser",
            x: ax + spacing * 0.52,
            y: fromBottom ? WORLD_H - 115 : 22,
            w: 16,
            h: 95 + difficulty * 45,
            phase: Math.random() * Math.PI * 2
          });
        }
      }
    }

    nextGenX += spacing;
  }

  function makeRockVerts(n) {
    var v = [];
    for (var i = 0; i < n; i++) {
      var a = (i / n) * Math.PI * 2;
      var rad = 0.78 + Math.random() * 0.32;
      v.push({ a: a, rad: rad });
    }
    return v;
  }

  function resetRun() {
    player = { x: 180, y: 270, vx: 340, vy: -40, r: 13, invuln: 0 };
    tether = null;
    anchors = [];
    orbs = [];
    hazards = [];
    particles = [];
    rings = [];
    trail = [];
    camX = 0;
    nextGenX = 330;
    score = 0;
    distM = 0;
    combo = 1;
    comboTimer = 0;
    shake = 0;
    revivedOnce = false;
    zoneIdx = 0;
    holding = false;

    for (var i = 0; i < 9; i++) generateSegment();
    updateHud();
  }

  function setupThumbScene() {
    resetRun();
    state = "playing";
    startOverlay.classList.add("hidden");
    overOverlay.classList.add("hidden");
    score = 4280;
    bestScore = Math.max(bestScore, 8950);
    bestVal.textContent = String(bestScore);
    distM = 620;
    combo = 4;
    comboTimer = 3;
    zoneIdx = 1;
    var anchor = anchors[1];
    player.x = anchor.x + 88;
    player.y = anchor.y + 132;
    player.vx = 480;
    player.vy = -190;
    tether = { anchor: anchor, len: 158 };
    camX = player.x - worldW * 0.34;
    for (var i = 0; i < 24; i++) {
      var ang = Math.atan2(player.y - anchor.y, player.x - anchor.x) - i * 0.065;
      trail.push({
        x: anchor.x + Math.cos(ang) * 158,
        y: anchor.y + Math.sin(ang) * 158
      });
    }
    spawnRing(anchor.x, anchor.y, "#f0abfc", 64);
    spawnParticles(player.x, player.y, "#fde047", 18, 120);
    updateHud();
  }

  function updateHud() {
    scoreVal.textContent = String(Math.floor(score));
    if (score > bestScore) {
      bestScore = Math.floor(score);
      bestVal.textContent = String(bestScore);
    }
    if (combo > 1) {
      comboPill.classList.remove("hidden");
      comboVal.textContent = "x" + combo;
    } else {
      comboPill.classList.add("hidden");
    }
    zoneBadge.textContent = ZONES[zoneIdx].name;
  }

  function findBestAnchor() {
    var best = null;
    var bestScoreVal = Infinity;
    for (var i = 0; i < anchors.length; i++) {
      var a = anchors[i];
      var dx = a.x - player.x;
      var dy = a.y - player.y;
      if (dx < -45 || dx > 340) continue;
      var d = Math.hypot(dx, dy);
      if (d < 40 || d > 360) continue;
      var metric = d - (dx > 0 ? 60 : 0);
      if (metric < bestScoreVal) {
        bestScoreVal = metric;
        best = a;
      }
    }
    return best;
  }

  function attachTether() {
    if (state !== "playing" || tether) return;
    var a = findBestAnchor();
    if (!a) return;
    var d = Math.hypot(player.x - a.x, player.y - a.y);
    tether = { anchor: a, len: Math.max(78, Math.min(250, d)) };
    a.used = true;
    sfxLatch();
    spawnRing(a.x, a.y, ZONES[zoneIdx].anchor, 52);
  }

  function releaseTether() {
    if (!tether) return;
    var a = tether.anchor;
    /* Slingshot boost if moving forward & upward cleanly */
    var boosted = player.vx > 270 && player.vy < 40;
    if (boosted) {
      player.vx = Math.min(680, player.vx * 1.16 + 45);
      player.vy = Math.max(-390, player.vy * 1.08 - 35);
      combo = Math.min(8, combo + 1);
      comboTimer = 4.2;
      score += 35 * combo;
      shake = Math.max(shake, 5);
      spawnRing(player.x, player.y, "#fde047", 56);
      spawnParticles(player.x, player.y, "#fde047", 14, 170);
    }
    sfxRelease(boosted);
    tether = null;
    updateHud();
  }

  function crash() {
    if (state !== "playing") return;
    state = "over";
    tether = null;
    holding = false;
    shake = 14;
    sfxCrash();
    spawnParticles(player.x, player.y, "#fb7185", 28, 240);
    spawnRing(player.x, player.y, "#fb7185", 95);

    try {
      window.localStorage.setItem(STORAGE_KEY, String(bestScore));
    } catch (e) {}

    finalScore.textContent = String(Math.floor(score));
    finalBest.textContent = String(bestScore);
    finalDist.textContent = Math.floor(distM) + "m";
    reviveBtn.classList.toggle("hidden", revivedOnce);
    overOverlay.classList.remove("hidden");
  }

  function startGame() {
    ensureAudio();
    resetRun();
    state = "playing";
    startOverlay.classList.add("hidden");
    overOverlay.classList.add("hidden");
    runsPlayed += 1;
  }

  playBtn.addEventListener("click", startGame);

  retryBtn.addEventListener("click", function () {
    if (runsPlayed > 0 && runsPlayed % 3 === 0 && window.PlayDeskAds) {
      window.PlayDeskAds.request("interstitial", "restart", function () {
        startGame();
      });
    } else {
      startGame();
    }
  });

  reviveBtn.addEventListener("click", function () {
    if (revivedOnce) return;
    var doRevive = function () {
      revivedOnce = true;
      overOverlay.classList.add("hidden");
      state = "playing";
      player.y = 240;
      player.vx = 360;
      player.vy = -80;
      player.invuln = 2.0;
      tether = null;
      spawnRing(player.x, player.y, "#5eead4", 80);
    };
    if (window.PlayDeskAds) {
      window.PlayDeskAds.request("rewarded", "revive", function () {
        doRevive();
      });
    } else {
      doRevive();
    }
  });

  /* Input handlers */
  function pressStart(e) {
    if (state !== "playing") return;
    if (e && e.target && e.target.closest && e.target.closest("button")) return;
    holding = true;
    attachTether();
  }
  function pressEnd() {
    holding = false;
    releaseTether();
  }

  canvas.addEventListener("pointerdown", function (e) {
    e.preventDefault();
    pressStart(e);
  });
  window.addEventListener("pointerup", pressEnd);
  window.addEventListener("pointercancel", pressEnd);

  window.addEventListener("keydown", function (e) {
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
      e.preventDefault();
      if (state === "start") {
        startGame();
        return;
      }
      if (!holding) pressStart();
    } else if (e.code === "KeyM") {
      muted = !muted;
      muteBtn.textContent = muted ? "SFX OFF" : "SFX ON";
    }
  });
  window.addEventListener("keyup", function (e) {
    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
      pressEnd();
    }
  });

  /* Physics update */
  function update(dt) {
    if (shake > 0) shake = Math.max(0, shake - dt * 28);

    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }
    for (var j = rings.length - 1; j >= 0; j--) {
      var r = rings[j];
      r.life -= dt;
      r.r += (r.maxR - r.r) * Math.min(1, dt * 9);
      if (r.life <= 0) rings.splice(j, 1);
    }

    if (state !== "playing") return;

    if (player.invuln > 0) player.invuln = Math.max(0, player.invuln - dt);

    if (holding && !tether) {
      attachTether();
    }

    var gravity = 640;
    player.vy += gravity * dt;

    /* Gentle forward momentum floor so the game stays brisk */
    if (player.vx < 220) player.vx += 180 * dt;
    if (player.vx > 690) player.vx -= 220 * dt;

    player.x += player.vx * dt;
    player.y += player.vy * dt;

    /* Pendulum constraint */
    if (tether) {
      var a = tether.anchor;
      var dx = player.x - a.x;
      var dy = player.y - a.y;
      var dist = Math.hypot(dx, dy) || 1;
      if (dist > tether.len) {
        var nx = dx / dist;
        var ny = dy / dist;
        player.x = a.x + nx * tether.len;
        player.y = a.y + ny * tether.len;
        var radialV = player.vx * nx + player.vy * ny;
        if (radialV > 0) {
          player.vx -= radialV * nx;
          player.vy -= radialV * ny;
        }
        /* Subtle tangential pump while swinging */
        var tx = -ny;
        var ty = nx;
        var tangV = player.vx * tx + player.vy * ty;
        var pump = tangV >= 0 ? 155 : -155;
        player.vx += tx * pump * dt;
        player.vy += ty * pump * dt;
      }
      /* Auto-release if way past anchor */
      if (player.x - a.x > tether.len * 0.92 && player.y < a.y - 10) {
        releaseTether();
      }
    }

    /* Trail */
    trail.push({ x: player.x, y: player.y });
    if (trail.length > 26) trail.shift();

    /* Camera */
    var targetCam = player.x - worldW * 0.3;
    camX += (targetCam - camX) * Math.min(1, dt * 8);

    /* Generate ahead & prune behind */
    while (nextGenX < camX + worldW + 600) generateSegment();
    while (anchors.length && anchors[0].x < camX - 240) anchors.shift();
    while (orbs.length && orbs[0].x < camX - 180) orbs.shift();
    while (hazards.length && hazards[0].x < camX - 240) hazards.shift();

    /* Distance & score */
    var newDist = Math.max(distM, (player.x - 180) / 10);
    if (newDist > distM) {
      score += (newDist - distM) * (1 + (combo - 1) * 0.25);
      distM = newDist;
    }

    var newZone = currentZone();
    if (newZone !== zoneIdx) {
      zoneIdx = newZone;
      spawnRing(player.x, player.y, ZONES[zoneIdx].accent, 110);
    }

    if (comboTimer > 0) {
      comboTimer -= dt;
      if (comboTimer <= 0) {
        combo = 1;
        comboTimer = 0;
      }
    }

    /* Collect orbs */
    for (var k = 0; k < orbs.length; k++) {
      var o = orbs[k];
      if (o.taken) continue;
      if (Math.hypot(player.x - o.x, player.y - o.y) < player.r + o.r + 6) {
        o.taken = true;
        combo = Math.min(8, combo + 1);
        comboTimer = 3.8;
        score += 25 * combo;
        sfxOrb(combo);
        spawnParticles(o.x, o.y, "#fde047", 10, 140);
      }
    }

    /* Bounds & hazards */
    if (player.y > WORLD_H + 35 || player.y < -45) {
      if (player.invuln > 0) {
        player.y = Math.max(40, Math.min(WORLD_H - 40, player.y));
        player.vy *= -0.6;
      } else {
        crash();
        return;
      }
    }

    if (player.invuln <= 0) {
      for (var h = 0; h < hazards.length; h++) {
        var hz = hazards[h];
        if (hz.type === "asteroid") {
          hz.rot += hz.vrot * dt;
          if (Math.hypot(player.x - hz.x, player.y - hz.y) < player.r + hz.r * 0.82) {
            crash();
            return;
          }
        } else if (hz.type === "laser") {
          hz.phase += dt * 4;
          if (
            player.x + player.r > hz.x - hz.w * 0.5 &&
            player.x - player.r < hz.x + hz.w * 0.5 &&
            player.y + player.r > hz.y &&
            player.y - player.r < hz.y + hz.h
          ) {
            crash();
            return;
          }
        }
      }
    }

    updateHud();
  }

  /* Render */
  function render(now) {
    var z = ZONES[zoneIdx];
    var grad = ctx.createLinearGradient(0, 0, 0, viewH);
    grad.addColorStop(0, z.bg1);
    grad.addColorStop(1, z.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, viewW, viewH);

    /* Parallax starfield */
    for (var i = 0; i < stars.length; i++) {
      var st = stars[i];
      var sx = ((st.x - camX * st.p) % (worldW + 200) + (worldW + 200)) % (worldW + 200) - 100;
      ctx.fillStyle = "rgba(220, 240, 255, " + st.a + ")";
      ctx.beginPath();
      ctx.arc(sx * scale, st.y * scale, st.r * scale, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.save();
    var sxOff = shake > 0 ? (Math.random() - 0.5) * shake : 0;
    var syOff = shake > 0 ? (Math.random() - 0.5) * shake : 0;
    ctx.translate(sxOff, syOff);
    ctx.scale(scale, scale);
    ctx.translate(-camX, 0);

    /* Subtle danger floor/ceiling glow */
    var botGrad = ctx.createLinearGradient(0, WORLD_H - 45, 0, WORLD_H);
    botGrad.addColorStop(0, "rgba(251, 113, 133, 0)");
    botGrad.addColorStop(1, "rgba(251, 113, 133, 0.25)");
    ctx.fillStyle = botGrad;
    ctx.fillRect(camX, WORLD_H - 45, worldW, 45);

    /* Highlight candidate anchor */
    var cand = !tether && state === "playing" ? findBestAnchor() : null;

    /* Anchors */
    for (var aIdx = 0; aIdx < anchors.length; aIdx++) {
      var a = anchors[aIdx];
      var pulse = Math.sin(now * 0.004 + a.pulse) * 3;
      var isTarget = cand === a || (tether && tether.anchor === a);

      ctx.strokeStyle = isTarget ? z.anchor : "rgba(126, 232, 250, 0.25)";
      ctx.lineWidth = isTarget ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.r + 12 + pulse, 0, Math.PI * 2);
      ctx.stroke();

      var ag = ctx.createRadialGradient(a.x, a.y, 2, a.x, a.y, a.r + 6);
      ag.addColorStop(0, "#ffffff");
      ag.addColorStop(0.5, z.anchor);
      ag.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = ag;
      ctx.beginPath();
      ctx.arc(a.x, a.y, a.r + 6, 0, Math.PI * 2);
      ctx.fill();
    }

    /* Orbs */
    for (var oIdx = 0; oIdx < orbs.length; oIdx++) {
      var o = orbs[oIdx];
      if (o.taken) continue;
      var bob = Math.sin(now * 0.005 + o.phase) * 4;
      ctx.fillStyle = "rgba(250, 204, 21, 0.25)";
      ctx.beginPath();
      ctx.arc(o.x, o.y + bob, o.r + 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fde047";
      ctx.beginPath();
      ctx.arc(o.x, o.y + bob, o.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(o.x - 2.5, o.y + bob - 2.5, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    /* Hazards */
    for (var hIdx = 0; hIdx < hazards.length; hIdx++) {
      var hz = hazards[hIdx];
      if (hz.type === "asteroid") {
        ctx.save();
        ctx.translate(hz.x, hz.y);
        ctx.rotate(hz.rot);
        ctx.fillStyle = "#2b1d38";
        ctx.strokeStyle = "#f43f5e";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        for (var v = 0; v < hz.verts.length; v++) {
          var vx = Math.cos(hz.verts[v].a) * hz.r * hz.verts[v].rad;
          var vy = Math.sin(hz.verts[v].a) * hz.r * hz.verts[v].rad;
          if (v === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else if (hz.type === "laser") {
        var glow = 0.65 + Math.sin(hz.phase) * 0.25;
        ctx.fillStyle = "rgba(244, 63, 94, " + (glow * 0.35) + ")";
        ctx.fillRect(hz.x - hz.w, hz.y, hz.w * 2, hz.h);
        ctx.fillStyle = "#fb7185";
        ctx.fillRect(hz.x - hz.w * 0.35, hz.y, hz.w * 0.7, hz.h);
        ctx.fillStyle = "#fff1f2";
        ctx.fillRect(hz.x - 2, hz.y, 4, hz.h);
      }
    }

    /* Tether beam */
    if (tether) {
      ctx.strokeStyle = "rgba(103, 232, 249, 0.35)";
      ctx.lineWidth = 8;
      ctx.beginPath();
      ctx.moveTo(tether.anchor.x, tether.anchor.y);
      ctx.lineTo(player.x, player.y);
      ctx.stroke();

      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(tether.anchor.x, tether.anchor.y);
      ctx.lineTo(player.x, player.y);
      ctx.stroke();
    }

    /* Comet trail */
    for (var tIdx = 1; tIdx < trail.length; tIdx++) {
      var frac = tIdx / trail.length;
      ctx.strokeStyle = "rgba(56, 189, 248, " + (frac * 0.65) + ")";
      ctx.lineWidth = frac * 12;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(trail[tIdx - 1].x, trail[tIdx - 1].y);
      ctx.lineTo(trail[tIdx].x, trail[tIdx].y);
      ctx.stroke();
    }

    /* Player comet */
    if (player && (player.invuln <= 0 || Math.floor(now / 80) % 2 === 0)) {
      var pg = ctx.createRadialGradient(player.x, player.y, 2, player.x, player.y, player.r + 14);
      pg.addColorStop(0, "#ffffff");
      pg.addColorStop(0.45, z.accent);
      pg.addColorStop(1, "rgba(56, 189, 248, 0)");
      ctx.fillStyle = pg;
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.r + 14, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(player.x, player.y, player.r * 0.72, 0, Math.PI * 2);
      ctx.fill();
    }

    /* Shockwave rings */
    for (var rIdx = 0; rIdx < rings.length; rIdx++) {
      var rg = rings[rIdx];
      ctx.globalAlpha = Math.max(0, rg.life / rg.maxLife);
      ctx.strokeStyle = rg.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(rg.x, rg.y, rg.r, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    /* Particles */
    for (var pIdx = 0; pIdx < particles.length; pIdx++) {
      var pt = particles[pIdx];
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.restore();
  }

  /* Main loop */
  var lastTime = performance.now();
  function loop(now) {
    var dt = Math.min(0.033, (now - lastTime) / 1000);
    lastTime = now;
    if (!THUMB_MODE) update(dt);
    render(now);
    requestAnimationFrame(loop);
  }

  if (THUMB_MODE) {
    resize();
    setupThumbScene();
    render(performance.now());
    window.addEventListener("load", function () { resize(); render(performance.now()); });
  } else {
    resetRun();
    requestAnimationFrame(loop);
  }
})();
