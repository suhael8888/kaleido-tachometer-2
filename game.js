(() => {
  'use strict';

  /**
   * Core configuration for the game screen and loop.
   */
  const CONFIG = {
    logicalWidth: 960,
    logicalHeight: 540,
    backgroundColor: '#070811',
    maxDeltaTime: 0.05, // seconds
    segments: 12,
    palette: [
      '#ff3e9d', // ruby magenta
      '#ff9f1c', // amber gold
      '#ffe66d', // sunlit topaz
      '#2ec4b6', // teal glass
      '#38f2ff', // electric cyan
      '#4361ee', // sapphire
      '#9b5de5', // amethyst
      '#34f5a8', // emerald
    ],
  };

  /**
   * Central game state.
   */
  const state = {
    screen: 'menu', // 'menu' | 'playing'
    running: false,
    lastTimestamp: 0,
    elapsedTime: 0,
    width: CONFIG.logicalWidth,
    height: CONFIG.logicalHeight,
    dpr: 1,
    settings: {
      glowEffects: true,
      backgroundRotation: true,
      soundEnabled: true,
    },
    particles: [],
    screenShake: 0,
    lastWarningSound: 0,
    keys: {
      left: false,
      right: false,
      up: false,
      down: false,
    },
    player: {
      x: 0.5, // normalized horizontally
      y: 0.78, // normalized vertically (feet position)
      vx: 0, // pixels/sec
      vy: 0, // pixels/sec
      width: 28,
      height: 36,
      facing: 1, // 1 = right, -1 = left
      grounded: false,
      coyoteTimer: 0,
      boostTimer: 0,
      animTime: 0,
      jumpBuffered: false,
    },
    interactions: {
      shardsCollected: 0,
      shardStates: [], // populated in resetInteractions()
      pulses: [], // glowing ring bursts on object interaction
    },
    unstableTiles: [],
    symmetryAxis: {
      misaligned: false,
      timer: 8.0, // seconds until next axis shift
      angle: 0, // smoothed visual tilt angle (radians)
    },
    tachNodes: [
      { x: 0.25, y: 0.78, flywheelIdx: 0, level: 1, active: false, color: '#ffd166', needleAngle: 0 },
      { x: 0.75, y: 0.78, flywheelIdx: 1, level: 1, active: false, color: '#ffd166', needleAngle: 0 },
      { x: 0.5, y: 0.34, flywheelIdx: 2, level: 1, active: false, color: '#38f2ff', needleAngle: 0 },
    ],
    flywheelAngles: [0, 0, 0],
    flywheelRpm: [1200, 1200, 1500],
    redlineRpm: 9000,
    safeMaxRpm: 8850, // hard governor cap strictly below redline
    hud: {
      score: 0,
      playTime: 0,
      timeLimit: 90, // seconds countdown per stage
      level: 1,
      unstableThreshold: 0.78, // ratio of redlineRpm
      anyUnstable: false,
      guide: {
        moved: false,
        activatedNode: false,
        collectedShard: false,
        safeHoldTime: 0,
        safeHoldTarget: 15, // seconds required below redline to complete Level 1
        level1Completed: false,
        overheatTime: 0,
        overheatLimit: 5, // seconds of continuous instability before failure
        failed: false,
      },
    },
  };

  /** @type {HTMLCanvasElement | null} */
  const canvas = document.getElementById('gameCanvas');
  if (!canvas) {
    throw new Error('Canvas element #gameCanvas not found.');
  }

  /** @type {CanvasRenderingContext2D | null} */
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to acquire 2D rendering context.');
  }

  // UI elements
  const mainMenu = document.getElementById('mainMenu');
  const gameHud = document.getElementById('gameHud');
  const playBtn = document.getElementById('playBtn');
  const backToMenuBtn = document.getElementById('backToMenuBtn');
  const levelCompletePanel = document.getElementById('levelCompletePanel');
  const levelFailPanel = document.getElementById('levelFailPanel');
  const completeScoreBreakdown = document.getElementById('completeScoreBreakdown');
  const failScoreText = document.getElementById('failScoreText');
  const continueBtn = document.getElementById('continueBtn');
  const replayFromCompleteBtn = document.getElementById('replayFromCompleteBtn');
  const restartLevelBtn = document.getElementById('restartLevelBtn');
  const glowToggle = document.getElementById('glowToggle');
  const motionToggle = document.getElementById('motionToggle');
  const soundToggle = document.getElementById('soundToggle');

  // Lightweight zero-dependency Web Audio synthesizer
  let audioCtx = null;
  let bgMusicGain = null;

  function ensureAudio() {
    if (!state.settings.soundEnabled) return null;
    if (!audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return null;
      audioCtx = new AudioContextClass();
      startBackgroundMusic();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function startBackgroundMusic() {
    if (!audioCtx || bgMusicGain) return;
    bgMusicGain = audioCtx.createGain();
    bgMusicGain.gain.value = state.settings.soundEnabled ? 0.04 : 0;

    const filter = audioCtx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;

    // Soft harmonic stained-glass drone chord (C4 + G4 + B4)
    [130.81, 196.0, 246.94].forEach((freq) => {
      const osc = audioCtx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      osc.connect(filter);
      osc.start();
    });

    filter.connect(bgMusicGain);
    bgMusicGain.connect(audioCtx.destination);
  }

  function playTone(freq, duration, type = 'sine', volume = 0.09, slideTo = null) {
    const ctxAudio = ensureAudio();
    if (!ctxAudio) return;
    const now = ctxAudio.currentTime;
    const osc = ctxAudio.createOscillator();
    const gain = ctxAudio.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctxAudio.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function playJumpSound() {
    playTone(260, 0.14, 'sine', 0.07, 520);
  }

  function playNodeSound(level) {
    const base = [260, 392, 523.25, 659.25][level] || 392;
    playTone(base, 0.22, 'triangle', 0.09, base * 1.12);
  }

  function playWarningSound() {
    if (state.elapsedTime - state.lastWarningSound < 1.1) return;
    state.lastWarningSound = state.elapsedTime;
    playTone(210, 0.18, 'sawtooth', 0.045, 160);
  }

  /**
   * Spawns glowing spark particles for feedback on jumps, nodes, shards, and collapses.
   */
  function spawnParticles(x, y, color, count = 10, speed = 130) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = (0.35 + Math.random() * 0.65) * speed;
      state.particles.push({
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - 25,
        life: 0.4 + Math.random() * 0.35,
        maxLife: 0.75,
        size: 2 + Math.random() * 3,
        color,
      });
    }
  }
  const navButtons = document.querySelectorAll('[data-panel]');
  const closeButtons = document.querySelectorAll('.panel-close');
  const panels = document.querySelectorAll('.panel-overlay');

  /**
   * Hides all secondary modal panels.
   */
  function hideAllPanels() {
    panels.forEach((panel) => panel.classList.add('is-hidden'));
  }

  /**
   * Resets interactive shard states and effect pulses.
   */
  function resetInteractions() {
    state.interactions.shardsCollected = 0;
    state.interactions.pulses = [];
    state.interactions.shardStates = ENVIRONMENT.shardPairs.map(() => [
      { active: true, respawnTimer: 0 },
      { active: true, respawnTimer: 0 },
    ]);
    state.unstableTiles = ENVIRONMENT.unstableTiles.map((tile) => ({
      ...tile,
      status: 'solid', // 'solid' | 'shaking' | 'collapsed'
      collapseTimer: 2.0, // exact 2-second collapse after step
      respawnTimer: 0,
    }));
  }

  /**
   * Spawns a glowing expanding ring effect at (x, y).
   */
  function spawnPulse(x, y, color, maxRadius = 46) {
    state.interactions.pulses.push({ x, y, color, r: 8, maxRadius, alpha: 1 });
  }

  /**
   * Triggers the Game Over overlay with a specific failure reason.
   * @param {string} reason
   */
  function triggerGameOver(reason) {
    const g = state.hud.guide;
    if (g.failed || g.level1Completed) return;
    g.failed = true;
    const currentTotal = Math.floor(state.hud.score) + state.interactions.shardsCollected * 100;
    const failTitle = levelFailPanel?.querySelector('h2');
    const failDesc = levelFailPanel?.querySelector('p');
    if (failTitle) failTitle.textContent = 'Game Over';
    if (failDesc) failDesc.textContent = reason;
    if (failScoreText) {
      failScoreText.textContent = `Score: ${currentTotal}  •  Held: ${g.safeHoldTime.toFixed(1)}s`;
    }
    levelFailPanel?.classList.remove('is-hidden');
  }

  /**
   * Resets player position and velocity onto the main base platform.
   */
  function resetPlayer() {
    const p = state.player;
    p.x = 0.5;
    p.y = 0.84 - 0.02; // top of main base platform
    p.vx = 0;
    p.vy = 0;
    p.facing = 1;
    p.grounded = true;
    p.coyoteTimer = 0.1;
    p.boostTimer = 0;
    p.animTime = 0;
    p.jumpBuffered = false;
    state.hud.score = 0;
    state.hud.playTime = 0;
    state.hud.level = 1;
    state.hud.anyUnstable = false;
    state.hud.guide.moved = false;
    state.hud.guide.activatedNode = false;
    state.hud.guide.collectedShard = false;
    state.hud.guide.safeHoldTime = 0;
    state.hud.guide.level1Completed = false;
    state.hud.guide.overheatTime = 0;
    state.hud.guide.failed = false;
    state.flywheelRpm = [1200, 1200, 1500];
    state.symmetryAxis.misaligned = false;
    state.symmetryAxis.timer = 8.0;
    state.symmetryAxis.angle = 0;
    state.tachNodes.forEach((node) => {
      node.active = false;
      node.level = 1;
    });
    hideAllPanels();
    resetInteractions();
  }

  /**
   * Switches between the main menu and the game screen.
   * @param {'menu' | 'playing'} screen
   */
  function setScreen(screen) {
    state.screen = screen;
    hideAllPanels();

    if (screen === 'playing') {
      resetPlayer();
      mainMenu?.classList.add('is-hidden');
      gameHud?.classList.remove('is-hidden');
    } else {
      mainMenu?.classList.remove('is-hidden');
      gameHud?.classList.add('is-hidden');
    }
  }

  /**
   * Cycles a tachometer node's active state and RPM level (0 -> 1 -> 2 -> 3 -> 0).
   */
  function adjustTachNode(node) {
    if (!node) return;
    if (!node.active) {
      node.active = true;
      node.level = 1;
    } else {
      node.level = (node.level + 1) % 4;
      node.active = node.level > 0;
    }
    const nx = state.width * node.x;
    const ny = state.height * node.y;
    spawnPulse(nx, ny, node.color, 44);
    spawnParticles(nx, ny, node.color, 12, 150);
    playNodeSound(node.level);
    state.screenShake = Math.max(state.screenShake, 3);

    // Adjusting the upper-center node realigns a misaligned symmetry axis
    if (node.flywheelIdx === 2 && state.symmetryAxis.misaligned) {
      state.symmetryAxis.misaligned = false;
      state.symmetryAxis.timer = 10.0;
      spawnPulse(state.width / 2, state.height / 2, '#38f2ff', Math.min(state.width, state.height) * 0.36);
    }
  }

  /**
   * Returns the tachometer node closest to the player in pixel coordinates.
   */
  function getNearestTachNode() {
    const px = state.player.x * state.width;
    const py = state.player.y * state.height - state.player.height * 0.5;
    let best = null;
    let bestDist = Infinity;

    for (const node of state.tachNodes) {
      const dist = Math.hypot(px - node.x * state.width, py - node.y * state.height);
      if (dist < bestDist) {
        bestDist = dist;
        best = node;
      }
    }
    return best;
  }

  /**
   * Handles mouse clicks on tachometer control nodes.
   */
  function handleCanvasClick(event) {
    if (state.screen !== 'playing') return;
    const rect = canvas.getBoundingClientRect();
    const mx = event.clientX - rect.left;
    const my = event.clientY - rect.top;

    for (const node of state.tachNodes) {
      const nx = state.width * node.x;
      const ny = state.height * node.y;
      if (Math.hypot(mx - nx, my - ny) <= 30) {
        adjustTachNode(node);
        return;
      }
    }
  }

  /**
   * Handles keyboard input for WASD, Arrow keys, and Spacebar tachometer control.
   */
  function handleKeyChange(event, isDown) {
    switch (event.code) {
      case 'ArrowLeft':
      case 'KeyA':
        state.keys.left = isDown;
        break;
      case 'ArrowRight':
      case 'KeyD':
        state.keys.right = isDown;
        break;
      case 'ArrowUp':
      case 'KeyW':
        if (isDown && !state.keys.up) {
          state.player.jumpBuffered = true;
        }
        state.keys.up = isDown;
        event.preventDefault();
        break;
      case 'ArrowDown':
      case 'KeyS':
        state.keys.down = isDown;
        event.preventDefault();
        break;
      case 'Space':
        if (isDown && !event.repeat && state.screen === 'playing') {
          adjustTachNode(getNearestTachNode());
        }
        event.preventDefault();
        break;
      default:
        break;
    }
  }

  /**
   * Wires up menu, navigation, mouse, and keyboard controls.
   */
  function bindUI() {
    playBtn?.addEventListener('click', () => setScreen('playing'));
    backToMenuBtn?.addEventListener('click', () => setScreen('menu'));

    continueBtn?.addEventListener('click', () => {
      hideAllPanels();
      state.hud.level = Math.max(2, state.hud.level + 1);
      state.hud.guide.overheatTime = 0;
      state.hud.guide.failed = false;
      state.flywheelRpm = [3200, 3600, 4100];
      state.tachNodes.forEach((node) => {
        node.active = true;
        node.level = 2;
      });
      spawnPulse(state.width / 2, state.height / 2, '#ff4fd8', Math.min(state.width, state.height) * 0.48);
    });

    replayFromCompleteBtn?.addEventListener('click', () => {
      resetPlayer();
    });

    restartLevelBtn?.addEventListener('click', () => {
      resetPlayer();
    });

    canvas.addEventListener('click', handleCanvasClick);
    window.addEventListener('keydown', (event) => handleKeyChange(event, true));
    window.addEventListener('keyup', (event) => handleKeyChange(event, false));

    navButtons.forEach((button) => {
      button.addEventListener('click', () => {
        const targetId = button.getAttribute('data-panel');
        const targetPanel = targetId ? document.getElementById(targetId) : null;
        if (!targetPanel) return;

        hideAllPanels();
        mainMenu?.classList.add('is-hidden');
        targetPanel.classList.remove('is-hidden');
      });
    });

    closeButtons.forEach((button) => {
      button.addEventListener('click', () => {
        hideAllPanels();
        mainMenu?.classList.remove('is-hidden');
      });
    });

    glowToggle?.addEventListener('change', (event) => {
      state.settings.glowEffects = event.target.checked;
    });

    motionToggle?.addEventListener('change', (event) => {
      state.settings.backgroundRotation = event.target.checked;
    });

    soundToggle?.addEventListener('change', (event) => {
      state.settings.soundEnabled = event.target.checked;
      if (bgMusicGain && audioCtx) {
        bgMusicGain.gain.setValueAtTime(event.target.checked ? 0.04 : 0, audioCtx.currentTime);
      }
    });
  }

  /**
   * Configures the canvas internal resolution for crisp HiDPI rendering.
   */
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    state.width = rect.width || CONFIG.logicalWidth;
    state.height = rect.height || CONFIG.logicalHeight;
    state.dpr = dpr;

    canvas.width = Math.round(state.width * dpr);
    canvas.height = Math.round(state.height * dpr);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Draws a single stained-glass ring of kaleidoscope petals.
   */
  function drawStainedGlassRing(innerR, outerR, segments, rotation, colorOffset, alpha) {
    const step = (Math.PI * 2) / segments;
    const { palette } = CONFIG;

    ctx.save();
    ctx.rotate(rotation);

    for (let i = 0; i < segments; i++) {
      const a0 = i * step;
      const a1 = a0 + step;
      const mid = (a0 + a1) / 2;
      const color = palette[(i + colorOffset) % palette.length];

      ctx.beginPath();
      ctx.arc(0, 0, outerR, a0, a1);
      ctx.lineTo(Math.cos(mid) * innerR, Math.sin(mid) * innerR);
      ctx.closePath();

      const grad = ctx.createRadialGradient(0, 0, innerR * 0.6, 0, 0, outerR);
      grad.addColorStop(0, `${color}aa`);
      grad.addColorStop(1, `${color}33`);

      ctx.globalAlpha = alpha;
      ctx.fillStyle = grad;
      ctx.fill();

      // Dark stained-glass leading line
      ctx.globalAlpha = 0.85;
      ctx.strokeStyle = 'rgba(7, 8, 17, 0.9)';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Inner jewel facet highlight
      ctx.globalAlpha = alpha * 0.55;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();
  }

  /**
   * Renders the glowing stained-glass kaleidoscope background.
   */
  function renderStainedGlassBackground(cx, cy, maxR, t) {
    const angle = state.settings.backgroundRotation ? t * 0.14 : 0;

    ctx.save();
    ctx.translate(cx, cy);

    if (state.settings.glowEffects) {
      ctx.shadowBlur = 18;
      ctx.shadowColor = 'rgba(56, 242, 255, 0.35)';
    }

    // Layered rose-window rings
    drawStainedGlassRing(maxR * 0.62, maxR * 1.15, CONFIG.segments, angle * 0.6, 0, 0.68);
    drawStainedGlassRing(maxR * 0.36, maxR * 0.7, CONFIG.segments, -angle, 2, 0.78);
    drawStainedGlassRing(maxR * 0.16, maxR * 0.42, CONFIG.segments, angle * 1.35, 5, 0.85);

    ctx.restore();

    // Soft glowing radial bloom at the center
    if (state.settings.glowEffects) {
      const bloom = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR * 0.68);
      bloom.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
      bloom.addColorStop(0.25, 'rgba(56, 242, 255, 0.18)');
      bloom.addColorStop(0.55, 'rgba(255, 79, 216, 0.12)');
      bloom.addColorStop(1, 'rgba(7, 8, 17, 0)');

      ctx.fillStyle = bloom;
      ctx.fillRect(0, 0, state.width, state.height);
    }

    // Subtle vignette to keep UI text crisp and readable
    const vignette = ctx.createRadialGradient(cx, cy, maxR * 0.2, cx, cy, maxR * 1.1);
    vignette.addColorStop(0, 'rgba(7, 8, 17, 0.08)');
    vignette.addColorStop(1, 'rgba(7, 8, 17, 0.68)');
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, state.width, state.height);
  }

  /**
   * Single-screen Phase 3 environment layout in normalized coordinates (0..1).
   */
  const ENVIRONMENT = {
    platforms: [
      { x: 0.5, y: 0.84, w: 0.52, h: 0.04, color: '#38f2ff' }, // main base
      { x: 0.24, y: 0.64, w: 0.2, h: 0.032, color: '#ff4fd8' }, // lower-left wing
      { x: 0.76, y: 0.64, w: 0.2, h: 0.032, color: '#ff4fd8' }, // lower-right wing
      { x: 0.5, y: 0.48, w: 0.24, h: 0.034, color: '#ffd166' }, // center sanctuary
      { x: 0.16, y: 0.36, w: 0.13, h: 0.028, color: '#34f5a8' }, // upper-left perch
      { x: 0.84, y: 0.36, w: 0.13, h: 0.028, color: '#34f5a8' }, // upper-right perch
    ],
    flywheels: [
      { x: 0.13, y: 0.78, r: 0.09, spokes: 8, speed: 0.65, color: '#ffd166' },
      { x: 0.87, y: 0.78, r: 0.09, spokes: 8, speed: -0.65, color: '#ffd166' },
      { x: 0.5, y: 0.22, r: 0.068, spokes: 6, speed: 0.9, color: '#38f2ff' },
    ],
    links: [
      { a: 0, b: 1, ratio: 1.0, color: '#ffd166' },
      { a: 0, b: 2, ratio: 0.75, color: '#38f2ff' },
      { a: 1, b: 2, ratio: 0.75, color: '#38f2ff' },
    ],
    shardPairs: [
      { offsetX: 0.17, y: 0.54, size: 15, color: '#ff4fd8', phase: 0 },
      { offsetX: 0.32, y: 0.3, size: 13, color: '#38f2ff', phase: 1.6 },
    ],
    unstableTiles: [
      { x: 0.39, y: 0.64, w: 0.085, h: 0.028 },
      { x: 0.61, y: 0.64, w: 0.085, h: 0.028 },
      { x: 0.5, y: 0.72, w: 0.1, h: 0.028 },
    ],
  };

  /**
   * Draws decorative rose-window stone/brass tracery and geometric patterns.
   */
  function drawRoseWindowTracery(cx, cy, arenaR, t) {
    ctx.save();
    ctx.translate(cx, cy);

    // Outer brass bezel rings
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.48)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, arenaR, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(10, 12, 24, 0.9)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, arenaR * 0.94, 0, Math.PI * 2);
    ctx.stroke();

    // Radial mullions
    const mullionCount = 12;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < mullionCount; i++) {
      const a = (i * Math.PI * 2) / mullionCount;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * arenaR * 0.14, Math.sin(a) * arenaR * 0.14);
      ctx.lineTo(Math.cos(a) * arenaR * 0.94, Math.sin(a) * arenaR * 0.94);
      ctx.stroke();
    }

    // Decorative diamond medallions along the outer border
    const medallionR = arenaR * 0.97;
    const pulse = 0.75 + Math.sin(t * 2) * 0.25;
    for (let i = 0; i < mullionCount; i++) {
      const a = (i * Math.PI * 2) / mullionCount + Math.PI / mullionCount;
      const mx = Math.cos(a) * medallionR;
      const my = Math.sin(a) * medallionR;
      const color = CONFIG.palette[i % CONFIG.palette.length];

      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(a);
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.75 * pulse;
      ctx.beginPath();
      ctx.moveTo(0, -6);
      ctx.lineTo(4, 0);
      ctx.lineTo(0, 6);
      ctx.lineTo(-4, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Draws a single rotating brass-and-glass flywheel with live RPM display.
   */
  function drawFlywheel(x, y, radius, spokes, angle, color, rpm = 0) {
    const ratio = Math.min(1, rpm / state.redlineRpm);
    const gaugeColor = ratio > 0.85 ? '#ff5c77' : ratio > 0.65 ? '#ffd166' : color;

    ctx.save();
    ctx.translate(x, y);

    // Outer RPM progress arc (relative to redline)
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.18, -Math.PI * 0.8, Math.PI * 0.8);
    ctx.stroke();

    ctx.strokeStyle = gaugeColor;
    ctx.beginPath();
    ctx.arc(0, 0, radius * 1.18, -Math.PI * 0.8, -Math.PI * 0.8 + ratio * Math.PI * 1.6);
    ctx.stroke();
    ctx.restore();

    ctx.rotate(angle);

    if (state.settings.glowEffects) {
      ctx.shadowBlur = 16;
      ctx.shadowColor = color;
    }

    // Outer gear teeth
    const teeth = spokes * 2;
    ctx.fillStyle = '#242942';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < teeth; i++) {
      const a = (i * Math.PI * 2) / teeth;
      ctx.save();
      ctx.rotate(a);
      ctx.beginPath();
      ctx.roundRect(radius * 0.94, -3.5, radius * 0.14, 7, 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Rim ring
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(4, radius * 0.14);
    ctx.stroke();

    // Inner glass backing
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.86, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(12, 16, 34, 0.72)';
    ctx.fill();

    // Spokes
    ctx.strokeStyle = 'rgba(255, 230, 160, 0.72)';
    ctx.lineWidth = 2.5;
    for (let i = 0; i < spokes; i++) {
      const a = (i * Math.PI * 2) / spokes;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * radius * 0.88, Math.sin(a) * radius * 0.88);
      ctx.stroke();
    }

    // Glowing hub
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.22, 0, Math.PI * 2);
    ctx.fillStyle = gaugeColor;
    ctx.fill();

    ctx.restore();

    // Live numeric RPM readout below the flywheel
    ctx.save();
    ctx.fillStyle = gaugeColor;
    ctx.font = '700 10px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${Math.round(rpm)} RPM`, x, y + radius * 1.26);
    ctx.restore();
  }

  /**
   * Draws a single stained-glass platform with glowing trim and rivets.
   */
  function drawPlatform(px, py, pw, ph, color) {
    const x = px - pw / 2;
    const y = py - ph / 2;

    ctx.save();
    if (state.settings.glowEffects) {
      ctx.shadowBlur = 14;
      ctx.shadowColor = color;
    }

    const grad = ctx.createLinearGradient(x, y, x, y + ph);
    grad.addColorStop(0, `${color}dd`);
    grad.addColorStop(0.35, 'rgba(18, 24, 48, 0.92)');
    grad.addColorStop(1, 'rgba(8, 10, 22, 0.96)');

    ctx.fillStyle = grad;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, pw, ph, ph / 2);
    ctx.fill();
    ctx.stroke();

    // Top highlight bevel
    ctx.shadowBlur = 0;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + ph / 2, y + 3);
    ctx.lineTo(x + pw - ph / 2, y + 3);
    ctx.stroke();

    // Brass corner rivets
    ctx.fillStyle = '#ffd166';
    const rivetInset = Math.max(10, ph * 0.65);
    ctx.beginPath();
    ctx.arc(x + rivetInset, py, 2.2, 0, Math.PI * 2);
    ctx.arc(x + pw - rivetInset, py, 2.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Draws paired symmetry-shard mechanisms linked by a glowing harmonic beam.
   */
  function drawSymmetryShards(cx, width, height, t) {
    ENVIRONMENT.shardPairs.forEach((pair, pairIdx) => {
      const bob = Math.sin(t * 2.1 + pair.phase) * 6;
      const y = height * pair.y + bob;
      const leftX = cx - width * pair.offsetX;
      const rightX = cx + width * pair.offsetX;
      const spin = t * 1.1 + pair.phase;
      const pairState = state.interactions.shardStates[pairIdx];
      const bothActive = pairState && pairState[0].active && pairState[1].active;

      // Connecting symmetry beam
      ctx.save();
      ctx.strokeStyle = pair.color;
      ctx.globalAlpha = bothActive ? 0.24 + Math.sin(t * 3 + pair.phase) * 0.1 : 0.08;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 8]);
      ctx.beginPath();
      ctx.moveTo(leftX, y);
      ctx.lineTo(rightX, y);
      ctx.stroke();
      ctx.restore();

      // Mirrored diamond crystal shards
      [[leftX, 1], [rightX, -1]].forEach(([sx, dir], sideIdx) => {
        const isActive = !pairState || pairState[sideIdx].active;
        if (!isActive) return;

        ctx.save();
        ctx.translate(sx, y);
        ctx.rotate(spin * dir);

        if (state.settings.glowEffects) {
          ctx.shadowBlur = 18;
          ctx.shadowColor = pair.color;
        }

        const s = pair.size;
        ctx.beginPath();
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.68, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.68, 0);
        ctx.closePath();

        ctx.fillStyle = `${pair.color}88`;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();

        // Inner core facet
        ctx.beginPath();
        ctx.arc(0, 0, s * 0.22, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();

        ctx.restore();
      });
    });

    // Expanding interaction pulse rings
    for (const pulse of state.interactions.pulses) {
      ctx.save();
      ctx.strokeStyle = pulse.color;
      ctx.globalAlpha = pulse.alpha;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(pulse.x, pulse.y, pulse.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Draws interactive symmetry-shard tachometer control nodes connected to flywheels.
   */
  function drawTachometerNodes(t) {
    const { width, height } = state;
    const nearest = getNearestTachNode();

    for (const node of state.tachNodes) {
      const nx = width * node.x;
      const ny = height * node.y;
      const fw = ENVIRONMENT.flywheels[node.flywheelIdx];
      const fx = width * fw.x;
      const fy = height * fw.y;
      const r = 22;

      // Glowing conduit connecting node to its flywheel
      ctx.save();
      ctx.strokeStyle = node.color;
      ctx.globalAlpha = node.active ? 0.55 + Math.sin(t * (2 + node.level * 2)) * 0.2 : 0.2;
      ctx.lineWidth = node.active ? 3 : 1.5;
      ctx.setLineDash(node.active ? [8, 5] : [4, 6]);
      ctx.lineDashOffset = node.active ? -t * (18 + node.level * 24) : 0;
      ctx.beginPath();
      ctx.moveTo(nx, ny);
      ctx.lineTo(fx, fy);
      ctx.stroke();
      ctx.restore();

      // Tachometer dial body
      ctx.save();
      ctx.translate(nx, ny);

      if (state.settings.glowEffects && node.active) {
        ctx.shadowBlur = 16 + node.level * 4;
        ctx.shadowColor = node.color;
      }

      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = node.active ? 'rgba(14, 20, 42, 0.92)' : 'rgba(10, 12, 24, 0.78)';
      ctx.fill();
      ctx.lineWidth = node === nearest ? 2.5 : 1.8;
      ctx.strokeStyle = node.active ? node.color : 'rgba(255, 255, 255, 0.35)';
      ctx.stroke();

      // Dial tick marks
      ctx.shadowBlur = 0;
      for (let i = 0; i <= 3; i++) {
        const a = -Math.PI * 0.8 + (i / 3) * (Math.PI * 1.6);
        ctx.strokeStyle = i <= node.level && node.active ? node.color : 'rgba(255, 255, 255, 0.25)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (r - 6), Math.sin(a) * (r - 6));
        ctx.lineTo(Math.cos(a) * (r - 2), Math.sin(a) * (r - 2));
        ctx.stroke();
      }

      // Sweeping RPM needle
      ctx.save();
      ctx.rotate(node.needleAngle);
      ctx.strokeStyle = node.active ? '#ffffff' : '#8b95b5';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-4, 0);
      ctx.lineTo(r - 7, 0);
      ctx.stroke();
      ctx.restore();

      // Center pin
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fillStyle = node.active ? node.color : '#8b95b5';
      ctx.fill();

      // Subtle level readout below dial
      ctx.fillStyle = node.active ? '#f8faff' : '#8b95b5';
      ctx.font = '700 10px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(node.active ? `RPM x${node.level}` : 'IDLE', 0, r + 5);

      ctx.restore();
    }
  }

  /**
   * Draws synchronized drive-belt conduits connecting linked flywheels.
   */
  function drawFlywheelLinks(t) {
    const { width, height } = state;

    for (const link of ENVIRONMENT.links) {
      const fwA = ENVIRONMENT.flywheels[link.a];
      const fwB = ENVIRONMENT.flywheels[link.b];
      const rpmAvg = ((state.flywheelRpm[link.a] || 0) + (state.flywheelRpm[link.b] || 0)) * 0.5;
      const intensity = Math.min(1, rpmAvg / state.redlineRpm);

      ctx.save();
      ctx.strokeStyle = link.color;
      ctx.globalAlpha = 0.18 + intensity * 0.4;
      ctx.lineWidth = 2 + intensity * 2;
      ctx.setLineDash([10, 8]);
      ctx.lineDashOffset = -t * (rpmAvg / 45);
      ctx.beginPath();
      ctx.moveTo(width * fwA.x, height * fwA.y);
      ctx.lineTo(width * fwB.x, height * fwB.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  /**
   * Draws unstable stained-glass floor tiles with crack lines, shake warning,
   * and exact 2.0s collapse countdown before dropping.
   */
  function drawUnstableTiles(t) {
    const { width, height } = state;

    for (const tile of state.unstableTiles) {
      if (tile.status === 'collapsed') continue;

      const pw = width * tile.w;
      const ph = height * tile.h;
      const isShaking = tile.status === 'shaking';
      const urgency = isShaking ? 1 - tile.collapseTimer / 2.0 : 0;
      const shakeX = isShaking ? Math.sin(t * (38 + urgency * 35)) * (2 + urgency * 3.5) : 0;
      const shakeY = isShaking ? Math.cos(t * 44) * (1 + urgency * 1.8) : 0;

      const px = width * tile.x + shakeX;
      const py = height * tile.y + shakeY;
      const x = px - pw / 2;
      const y = py - ph / 2;
      const borderColor = isShaking ? '#ff5c77' : '#ff9f1c';

      ctx.save();
      if (state.settings.glowEffects && isShaking) {
        ctx.shadowBlur = 14 + urgency * 10;
        ctx.shadowColor = '#ff5c77';
      }

      ctx.fillStyle = isShaking ? 'rgba(64, 16, 28, 0.92)' : 'rgba(38, 24, 18, 0.88)';
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = isShaking ? 2.5 : 1.8;
      ctx.beginPath();
      ctx.roundRect(x, y, pw, ph, 5);
      ctx.fill();
      ctx.stroke();

      // Cracked glass lines
      ctx.shadowBlur = 0;
      ctx.strokeStyle = isShaking ? '#ff99aa' : 'rgba(255, 209, 102, 0.6)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(x + pw * 0.25, y);
      ctx.lineTo(x + pw * 0.36, y + ph * 0.6);
      ctx.lineTo(x + pw * 0.5, y + ph);
      ctx.moveTo(x + pw * 0.72, y);
      ctx.lineTo(x + pw * 0.64, y + ph * 0.55);
      ctx.stroke();

      // Countdown bar & seconds label while shaking
      if (isShaking) {
        const ratio = Math.max(0, tile.collapseTimer / 2.0);
        ctx.fillStyle = '#ff5c77';
        ctx.fillRect(x + 4, y + ph - 4, (pw - 8) * ratio, 3);

        ctx.fillStyle = '#ffd1d9';
        ctx.font = '700 10px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${Math.max(0, tile.collapseTimer).toFixed(1)}s`, px, y - 3);
      }

      ctx.restore();
    }
  }

  /**
   * Renders the full single-screen Phase 3–14 stained-glass environment.
   */
  function renderGameEnvironment(cx, cy, t) {
    const { width, height } = state;
    const arenaR = Math.min(width, height) * 0.46;

    // 1. Rose-window architectural tracery & decorative patterns
    drawRoseWindowTracery(cx, cy, arenaR, t);

    // 2. Synchronized drive-belt links connecting flywheels
    drawFlywheelLinks(t);

    // 3. Mechanical rotating flywheels (driven by tachometer nodes & links)
    ENVIRONMENT.flywheels.forEach((fw, idx) => {
      drawFlywheel(
        width * fw.x,
        height * fw.y,
        Math.min(width, height) * fw.r,
        fw.spokes,
        state.flywheelAngles[idx] || 0,
        fw.color,
        state.flywheelRpm[idx] || 0
      );
    });

    // 4. Tachometer control nodes & flywheel conduits
    drawTachometerNodes(t);

    // 5. Symmetry-shard mechanisms
    drawSymmetryShards(cx, width, height, t);

    // 6. Stained-glass platforms
    for (const plat of ENVIRONMENT.platforms) {
      drawPlatform(
        width * plat.x,
        height * plat.y,
        width * plat.w,
        height * plat.h,
        plat.color
      );
    }

    // 7. Unstable floor tiles (2-second collapse)
    drawUnstableTiles(t);
  }

  /**
   * Updates player movement, gravity, jumping, and platform collisions.
   */
  function updatePlayer(dt) {
    const p = state.player;
    const { width, height } = state;

    const maxSpeed = Math.max(240, width * 0.34);
    const accel = maxSpeed * 9;
    const friction = maxSpeed * 10;
    const gravity = Math.max(1050, height * 2.15);
    const jumpVelocity = -Math.max(460, height * 0.96);

    // Horizontal input (WASD / Arrow keys; inverted while symmetry axis is misaligned)
    const rawMoveDir = (state.keys.right ? 1 : 0) - (state.keys.left ? 1 : 0);
    const moveDir = state.symmetryAxis.misaligned ? -rawMoveDir : rawMoveDir;
    if (moveDir !== 0) {
      p.vx += moveDir * accel * dt;
      if (Math.abs(p.vx) > maxSpeed) {
        p.vx = Math.sign(p.vx) * maxSpeed;
      }
      p.facing = moveDir;
    } else if (Math.abs(p.vx) > 0) {
      const decel = friction * dt;
      if (Math.abs(p.vx) <= decel) {
        p.vx = 0;
      } else {
        p.vx -= Math.sign(p.vx) * decel;
      }
    }

    // Update boost & coyote timers
    if (p.boostTimer > 0) p.boostTimer = Math.max(0, p.boostTimer - dt);
    if (p.grounded) {
      p.coyoteTimer = 0.1;
    } else {
      p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
    }

    // Jump (with coyote time)
    if (p.jumpBuffered && p.coyoteTimer > 0) {
      p.vy = jumpVelocity;
      p.grounded = false;
      p.coyoteTimer = 0;
      p.jumpBuffered = false;
      playJumpSound();
      spawnParticles(p.x * width, p.y * height, '#38f2ff', 7, 90);
    } else if (p.jumpBuffered && p.coyoteTimer <= 0) {
      p.jumpBuffered = false;
    }

    // Drop faster when holding Down / S
    const effectiveGravity = state.keys.down && !p.grounded ? gravity * 1.45 : gravity;
    p.vy += effectiveGravity * dt;

    // Convert normalized coordinates to pixels for collision resolution
    let px = p.x * width;
    let py = p.y * height;
    const prevY = py;

    px += p.vx * dt;
    py += p.vy * dt;

    // Horizontal arena bounds
    const halfW = p.width / 2;
    const margin = Math.max(24, width * 0.04);
    if (px < margin + halfW) {
      px = margin + halfW;
      p.vx = 0;
    } else if (px > width - margin - halfW) {
      px = width - margin - halfW;
      p.vx = 0;
    }

    // One-way top platform collisions
    p.grounded = false;
    if (p.vy >= 0 && !state.keys.down) {
      for (const plat of ENVIRONMENT.platforms) {
        const platLeft = width * (plat.x - plat.w / 2);
        const platRight = width * (plat.x + plat.w / 2);
        const platTop = height * (plat.y - plat.h / 2);

        const withinX = px + halfW * 0.8 > platLeft && px - halfW * 0.8 < platRight;
        const crossedTop = prevY <= platTop + 6 && py >= platTop;

        if (withinX && crossedTop) {
          py = platTop;
          p.vy = 0;
          p.grounded = true;
          break;
        }
      }

      // Unstable floor tile collisions (trigger 2.0s collapse countdown on step)
      if (!p.grounded) {
        for (const tile of state.unstableTiles) {
          if (tile.status === 'collapsed') continue;

          const tileLeft = width * (tile.x - tile.w / 2);
          const tileRight = width * (tile.x + tile.w / 2);
          const tileTop = height * (tile.y - tile.h / 2);

          const withinX = px + halfW * 0.8 > tileLeft && px - halfW * 0.8 < tileRight;
          const crossedTop = prevY <= tileTop + 6 && py >= tileTop;

          if (withinX && crossedTop) {
            py = tileTop;
            p.vy = 0;
            p.grounded = true;
            if (tile.status === 'solid') {
              tile.status = 'shaking';
              tile.collapseTimer = 2.0;
            }
            break;
          }
        }
      }
    }

    // Update unstable tile timers (exact 2.0s collapse, 4.0s respawn)
    for (const tile of state.unstableTiles) {
      if (tile.status === 'shaking') {
        tile.collapseTimer -= dt;
        if (tile.collapseTimer <= 0) {
          tile.status = 'collapsed';
          tile.respawnTimer = 4.0;
          spawnPulse(width * tile.x, height * tile.y, '#ff5c77', 42);
        }
      } else if (tile.status === 'collapsed') {
        tile.respawnTimer -= dt;
        if (tile.respawnTimer <= 0) {
          tile.status = 'solid';
          tile.collapseTimer = 2.0;
        }
      }
    }

    // Top ceiling boundary so the player never clips out of view
    const topLimit = p.height + 10;
    if (py < topLimit) {
      py = topLimit;
      if (p.vy < 0) p.vy = 0;
    }

    // Floor danger zone: falling off the bottom triggers Game Over
    const floorY = height * 0.96;
    if (py > floorY) {
      py = floorY;
      p.vy = 0;
      p.grounded = true;
      if (state.screen === 'playing' && !state.hud.guide.failed && !state.hud.guide.level1Completed) {
        spawnPulse(px, py, '#ff5c77', 54);
        triggerGameOver('You fell into the abyss below the rose window.');
      }
    }

    // Interactive Symmetry-Shard collisions
    const playerCenterX = px;
    const playerCenterY = py - p.height * 0.5;
    ENVIRONMENT.shardPairs.forEach((pair, pairIdx) => {
      const bob = Math.sin(state.elapsedTime * 2.1 + pair.phase) * 6;
      const sy = height * pair.y + bob;
      const leftX = width * 0.5 - width * pair.offsetX;
      const rightX = width * 0.5 + width * pair.offsetX;
      const pairState = state.interactions.shardStates[pairIdx];
      if (!pairState) return;

      [leftX, rightX].forEach((sx, sideIdx) => {
        const shard = pairState[sideIdx];
        if (!shard.active) {
          shard.respawnTimer -= dt;
          if (shard.respawnTimer <= 0) {
            shard.active = true;
          }
          return;
        }

        const dist = Math.hypot(playerCenterX - sx, playerCenterY - sy);
        if (dist < pair.size + p.width * 0.6) {
          shard.active = false;
          shard.respawnTimer = 3.5;
          state.interactions.shardsCollected += 1;
          p.boostTimer = 0.25;
          spawnPulse(sx, sy, pair.color, 52);
        }
      });
    });

    // Interactive Flywheel bounce boost collisions
    if (p.boostTimer <= 0) {
      for (const fw of ENVIRONMENT.flywheels) {
        const fx = width * fw.x;
        const fy = height * fw.y;
        const fr = Math.min(width, height) * fw.r;
        const dx = playerCenterX - fx;
        const dy = playerCenterY - fy;
        const dist = Math.hypot(dx, dy);

        if (dist < fr + p.width * 0.45) {
          const nx = dx / (dist || 1);
          const ny = dy / (dist || 1);
          px = fx + nx * (fr + p.width * 0.5);
          py = fy + ny * (fr + p.width * 0.5) + p.height * 0.5;
          p.vx = Math.sign(fw.speed) * maxSpeed * 0.9 + nx * maxSpeed * 0.5;
          p.vy = jumpVelocity * 0.88;
          p.grounded = false;
          p.boostTimer = 0.28;
          spawnPulse(fx, fy, fw.color, fr * 1.45);
          break;
        }
      }
    }

    // Update expanding pulse rings
    for (let i = state.interactions.pulses.length - 1; i >= 0; i--) {
      const pulse = state.interactions.pulses[i];
      pulse.r += dt * 160;
      pulse.alpha = Math.max(0, 1 - pulse.r / pulse.maxRadius);
      if (pulse.alpha <= 0) {
        state.interactions.pulses.splice(i, 1);
      }
    }

    // Save back as normalized coordinates
    p.x = px / width;
    p.y = py / height;

    // Advance animation timer faster while moving
    const speedRatio = Math.abs(p.vx) / maxSpeed;
    p.animTime += dt * (2.5 + speedRatio * 9);
  }

  /**
   * Draws the animated stained-glass prism player character.
   */
  function drawPlayer() {
    const p = state.player;
    const px = p.x * state.width;
    const py = p.y * state.height;
    const moving = Math.abs(p.vx) > 12;
    const speedRatio = Math.min(Math.abs(p.vx) / Math.max(240, state.width * 0.34), 1);

    // Subtle idle bob / run bounce / jump squash-stretch
    const bob = p.grounded
      ? Math.abs(Math.sin(p.animTime)) * (moving ? 5 : 2)
      : 0;
    const stretchY = p.grounded ? 1 - Math.sin(p.animTime * 2) * 0.03 * speedRatio : (p.vy < 0 ? 1.12 : 0.94);
    const stretchX = 1 / stretchY;
    const lean = (p.vx / Math.max(240, state.width * 0.34)) * 0.14;

    ctx.save();
    ctx.translate(px, py - bob);

    // Ground shadow
    if (p.grounded) {
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.ellipse(0, bob + 2, p.width * 0.55, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.rotate(lean);
    ctx.scale(stretchX, stretchY);

    if (state.settings.glowEffects) {
      ctx.shadowBlur = 18;
      ctx.shadowColor = '#38f2ff';
    }

    // Animated legs
    const legSwing = p.grounded && moving ? Math.sin(p.animTime * 1.4) * 6 : (p.grounded ? 0 : 4);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-6, -10);
    ctx.lineTo(-6 - legSwing, -1);
    ctx.moveTo(6, -10);
    ctx.lineTo(6 + legSwing, -1);
    ctx.stroke();

    // Prism torso
    const bodyGrad = ctx.createLinearGradient(0, -p.height, 0, -8);
    bodyGrad.addColorStop(0, '#38f2ff');
    bodyGrad.addColorStop(0.55, '#34f5a8');
    bodyGrad.addColorStop(1, '#ff4fd8');

    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(-p.width / 2, -p.height, p.width, p.height - 8, 10);
    ctx.fill();
    ctx.stroke();

    // Expressive glowing visor & eye
    const eyeOffsetX = p.facing * 4;
    ctx.fillStyle = 'rgba(7, 8, 17, 0.85)';
    ctx.beginPath();
    ctx.roundRect(-9, -p.height + 7, 18, 9, 4.5);
    ctx.fill();

    ctx.fillStyle = '#ffd166';
    ctx.beginPath();
    ctx.arc(eyeOffsetX - 3, -p.height + 11.5, 2.2, 0, Math.PI * 2);
    ctx.arc(eyeOffsetX + 3, -p.height + 11.5, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Floating spinning tachometer crown halo
    const haloY = -p.height - 8 + Math.sin(p.animTime * 1.2) * 2;
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, haloY, 9, 3.2, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.restore();
  }

  /**
   * Returns a smooth, capped difficulty scalar for gradual pressure ramping.
   */
  function getChallengeMultiplier() {
    return Math.min(1.8, 1 + Math.max(0, state.hud.level - 1) * 0.18);
  }

  /**
   * Updates tachometer node needles, coupled flywheel RPMs across gear links,
   * and synchronized rotation angles while enforcing the safe limit below redline.
   */
  function updateTachometers(dt) {
    const isLevel2Plus = state.hud.level >= 2;
    const challenge = getChallengeMultiplier();
    const baseTargets = [1200, 3200, 5800, 8200];
    const couplingFactor = isLevel2Plus ? Math.min(0.7, 0.45 + (challenge - 1) * 0.25) : 0.35;
    const waveAmp = isLevel2Plus ? Math.min(780, 480 * challenge) : 320;
    const speedBoost = isLevel2Plus ? Math.min(1.45, 1.15 + (challenge - 1) * 0.2) : 1.0;
    const visualScale = 0.024 * speedBoost; // scales rad/s from real RPM

    // 1. Compute each flywheel's base target from its own tachometer node
    const selfTargets = ENVIRONMENT.flywheels.map((_, idx) => {
      const node = state.tachNodes[idx];
      const baseRpm = node && node.active ? baseTargets[node.level] : baseTargets[0];
      const wave =
        Math.sin(state.elapsedTime * ((isLevel2Plus ? 1.75 : 1.2) + idx * 0.45) + idx * 1.7) * waveAmp +
        Math.sin(state.elapsedTime * (isLevel2Plus ? 3.8 : 2.9) + idx) * (waveAmp * 0.38);
      return Math.min(state.safeMaxRpm, Math.max(600, baseRpm + wave));
    });

    // 2. Blend in coupled influence from connected flywheels using gear ratios
    const coupledTargets = [...selfTargets];
    for (const link of ENVIRONMENT.links) {
      const pullToA = selfTargets[link.b] * link.ratio;
      const pullToB = selfTargets[link.a] / link.ratio;
      coupledTargets[link.a] += (pullToA - selfTargets[link.a]) * couplingFactor;
      coupledTargets[link.b] += (pullToB - selfTargets[link.b]) * couplingFactor;
    }

    // 3. Smoothly update RPMs, needles, and synchronized rotation angles
    state.tachNodes.forEach((node, idx) => {
      const targetAngle = node.active
        ? -Math.PI * 0.8 + (node.level / 3) * (Math.PI * 1.6)
        : -Math.PI * 0.8;
      node.needleAngle += (targetAngle - node.needleAngle) * Math.min(1, dt * 8);

      const fIdx = node.flywheelIdx;
      const desiredRpm = Math.min(state.safeMaxRpm, Math.max(600, coupledTargets[fIdx]));
      const currentRpm = state.flywheelRpm[fIdx];
      const nextRpm = currentRpm + (desiredRpm - currentRpm) * Math.min(1, dt * 2.4);
      state.flywheelRpm[fIdx] = Math.min(state.safeMaxRpm, Math.max(400, nextRpm));

      // Angular velocity omega = rpm * (2 * PI / 60), signed by wheel direction
      const fw = ENVIRONMENT.flywheels[fIdx];
      const dir = Math.sign(fw.speed) || 1;
      const omega = state.flywheelRpm[fIdx] * ((Math.PI * 2) / 60) * visualScale;
      state.flywheelAngles[fIdx] += dir * omega * dt;
    });
  }

  /**
   * Updates HUD timer, score, level progression, and instability detection.
   */
  function updateHud(dt) {
    state.hud.playTime += dt;

    // Misaligned symmetry axis shifts dynamically in Level 2+ with fair floor
    const axis = state.symmetryAxis;
    if (state.hud.level >= 2) {
      const challenge = getChallengeMultiplier();
      axis.timer -= dt;
      if (axis.timer <= 0) {
        axis.misaligned = !axis.misaligned;
        const baseInterval = axis.misaligned ? 7.5 : 9.0;
        axis.timer = Math.max(5.0, baseInterval / challenge);
        spawnPulse(state.width / 2, state.height / 2, axis.misaligned ? '#ff4fd8' : '#38f2ff', Math.min(state.width, state.height) * 0.34);
      }
    } else {
      axis.misaligned = false;
    }
    const targetTilt = axis.misaligned ? 0.32 : 0; // ~18 degrees
    axis.angle += (targetTilt - axis.angle) * Math.min(1, dt * 6);

    let unstable = false;
    let activeCount = 0;
    for (let i = 0; i < state.flywheelRpm.length; i++) {
      const ratio = state.flywheelRpm[i] / state.redlineRpm;
      if (ratio >= state.hud.unstableThreshold) {
        unstable = true;
      }
      if (state.tachNodes[i]?.active) {
        activeCount += 1;
      }
    }
    state.hud.anyUnstable = unstable;

    // Earn points steadily when running active, stable flywheels
    if (activeCount > 0 && !unstable) {
      state.hud.score += activeCount * 15 * dt;
    }

    const shardBonus = state.interactions.shardsCollected * 100;
    const totalScore = Math.floor(hudScoreValue()) + shardBonus;
    state.hud.level = 1 + Math.floor(totalScore / 500);

    // Track Level 1 guided starter steps
    if (Math.abs(state.player.vx) > 20 || !state.player.grounded) {
      state.hud.guide.moved = true;
    }
    if (activeCount > 0) {
      state.hud.guide.activatedNode = true;
    }
    if (state.interactions.shardsCollected > 0) {
      state.hud.guide.collectedShard = true;
    }

    // Level 1 objective: keep all flywheels below redline for the required duration
    const g = state.hud.guide;
    if (!g.level1Completed && !g.failed && state.hud.level === 1) {
      if (activeCount > 0 && !unstable) {
        g.safeHoldTime = Math.min(g.safeHoldTarget, g.safeHoldTime + dt);
        g.overheatTime = Math.max(0, g.overheatTime - dt * 1.2);
        if (g.safeHoldTime >= g.safeHoldTarget) {
          g.level1Completed = true;
          const baseScore = Math.floor(state.hud.score);
          const bonusShards = state.interactions.shardsCollected * 100;
          const completionBonus = 300;
          state.hud.score += completionBonus;
          const total = baseScore + bonusShards + completionBonus;
          if (completeScoreBreakdown) {
            completeScoreBreakdown.textContent =
              `Active: ${baseScore}  •  Shards: ${bonusShards}  •  Bonus: ${completionBonus}  •  Total: ${total}`;
          }
          levelCompletePanel?.classList.remove('is-hidden');
          spawnPulse(state.width / 2, state.height / 2, '#34f5a8', Math.min(state.width, state.height) * 0.45);
        }
      } else if (unstable) {
        g.safeHoldTime = Math.max(0, g.safeHoldTime - dt * 1.5);
        g.overheatTime += dt;
        playWarningSound();
        state.screenShake = Math.max(state.screenShake, 2.5);
        if (g.overheatTime >= g.overheatLimit) {
          triggerGameOver('A flywheel overheated past the redline limit.');
        }
      }
    }

    // Timer expiration lose condition
    if (!g.failed && !g.level1Completed && state.hud.playTime >= state.hud.timeLimit) {
      triggerGameOver('Time expired before stabilizing the rose window.');
    }
  }

  function hudScoreValue() {
    return state.hud.score;
  }

  /**
   * Draws the Phase 9 HUD: score, timer, level, flywheel speeds, redline
   * bars, and instability warning feedback.
   */
  function drawHud() {
    const { width, height, hud, redlineRpm, flywheelRpm } = state;
    const totalScore = Math.floor(hud.score) + state.interactions.shardsCollected * 100;
    const remaining = Math.max(0, hud.timeLimit - hud.playTime);
    const mins = Math.floor(remaining / 60);
    const secs = Math.floor(remaining % 60);
    const timeStr = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;

    // Visual misaligned symmetry axis beam across the center of the rose window
    if (Math.abs(state.symmetryAxis.angle) > 0.01) {
      ctx.save();
      ctx.translate(width / 2, height / 2);
      ctx.rotate(state.symmetryAxis.angle);
      ctx.strokeStyle = 'rgba(255, 79, 216, 0.55)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([12, 8]);
      ctx.beginPath();
      ctx.moveTo(0, -height * 0.6);
      ctx.lineTo(0, height * 0.6);
      ctx.stroke();
      ctx.restore();
    }

    if (state.symmetryAxis.misaligned && !hud.anyUnstable) {
      ctx.save();
      const axW = 300;
      const axH = 28;
      const axX = (width - axW) / 2;
      const axY = 16;
      ctx.fillStyle = 'rgba(44, 12, 48, 0.86)';
      ctx.strokeStyle = '#ff4fd8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(axX, axY, axW, axH, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ffb3ef';
      ctx.font = '700 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('AXIS MISALIGNED — ADJUST TOP NODE', width / 2, axY + axH / 2);
      ctx.restore();
    }

    // Pulsing edge vignette when any flywheel is unstable
    if (hud.anyUnstable) {
      const pulse = 0.22 + Math.sin(state.elapsedTime * 9) * 0.14;
      const danger = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.28,
        width / 2,
        height / 2,
        Math.hypot(width, height) * 0.52
      );
      danger.addColorStop(0, 'rgba(255, 60, 90, 0)');
      danger.addColorStop(1, `rgba(255, 60, 90, ${pulse})`);
      ctx.fillStyle = danger;
      ctx.fillRect(0, 0, width, height);

      // Top-center instability warning pill
      ctx.save();
      const alertW = 280;
      const alertH = 30;
      const ax = (width - alertW) / 2;
      const ay = 16;
      ctx.fillStyle = 'rgba(48, 10, 20, 0.88)';
      ctx.strokeStyle = '#ff5c77';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(ax, ay, alertW, alertH, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ff99aa';
      ctx.font = '700 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('WARNING: FLYWHEEL UNSTABLE', width / 2, ay + alertH / 2);
      ctx.restore();
    }

    // Top-right stat pill: Score | Timer | Level
    ctx.save();
    const pillW = 276;
    const pillH = 36;
    const px = width - pillW - 14;
    const py = 14;
    ctx.fillStyle = 'rgba(12, 16, 34, 0.78)';
    ctx.strokeStyle = hud.anyUnstable ? 'rgba(255, 92, 119, 0.75)' : 'rgba(56, 242, 255, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(px, py, pillW, pillH, 999);
    ctx.fill();
    ctx.stroke();

    ctx.font = '700 12px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';

    ctx.fillStyle = '#ffd166';
    ctx.textAlign = 'left';
    ctx.fillText(`SCORE ${totalScore}`, px + 16, py + pillH / 2);

    ctx.fillStyle = '#38f2ff';
    ctx.textAlign = 'center';
    ctx.fillText(timeStr, px + pillW * 0.56, py + pillH / 2);

    ctx.fillStyle = '#34f5a8';
    ctx.textAlign = 'right';
    ctx.fillText(`LVL ${hud.level}`, px + pillW - 16, py + pillH / 2);
    ctx.restore();

    // Bottom-center flywheel telemetry strip with redline indicators
    const cardW = 132;
    const cardH = 34;
    const gap = 10;
    const totalW = flywheelRpm.length * cardW + (flywheelRpm.length - 1) * gap;
    const startX = (width - totalW) / 2;
    const startY = height - cardH - 10;

    flywheelRpm.forEach((rpm, idx) => {
      const ratio = Math.min(1, rpm / redlineRpm);
      const isUnstable = ratio >= hud.unstableThreshold;
      const isWarn = ratio >= 0.65 && !isUnstable;
      const statusColor = isUnstable ? '#ff5c77' : isWarn ? '#ffd166' : '#34f5a8';
      const cx = startX + idx * (cardW + gap);

      ctx.save();
      ctx.fillStyle = isUnstable ? 'rgba(54, 12, 22, 0.88)' : 'rgba(12, 16, 34, 0.78)';
      ctx.strokeStyle = isUnstable ? '#ff5c77' : 'rgba(255, 255, 255, 0.2)';
      ctx.lineWidth = isUnstable ? 2 : 1;
      ctx.beginPath();
      ctx.roundRect(cx, startY, cardW, cardH, 8);
      ctx.fill();
      ctx.stroke();

      // Label + RPM
      ctx.fillStyle = '#eef2ff';
      ctx.font = '700 10px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(`FW-${idx + 1}`, cx + 8, startY + 6);

      ctx.fillStyle = statusColor;
      ctx.textAlign = 'right';
      ctx.fillText(`${Math.round(rpm)} RPM`, cx + cardW - 8, startY + 6);

      // Bar + redline tick marker
      const barX = cx + 8;
      const barY = startY + 22;
      const barW = cardW - 16;
      const barH = 5;

      ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
      ctx.beginPath();
      ctx.roundRect(barX, barY, barW, barH, 3);
      ctx.fill();

      ctx.fillStyle = statusColor;
      ctx.beginPath();
      ctx.roundRect(barX, barY, Math.max(4, barW * ratio), barH, 3);
      ctx.fill();

      // Redline marker at threshold
      const markX = barX + barW * hud.unstableThreshold;
      ctx.strokeStyle = '#ff5c77';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(markX, barY - 2);
      ctx.lineTo(markX, barY + barH + 2);
      ctx.stroke();

      ctx.restore();
    });

    // Level 2+ mode badge (top-left below Menu button)
    if (hud.level >= 2) {
      ctx.save();
      const bx = 14;
      const by = 58;
      const bw = 228;
      const bh = 36;
      ctx.fillStyle = 'rgba(32, 12, 42, 0.8)';
      ctx.strokeStyle = hud.anyUnstable ? 'rgba(255, 92, 119, 0.8)' : 'rgba(255, 79, 216, 0.65)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#ff8fe8';
      ctx.font = '700 11px system-ui, -apple-system, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(`LEVEL ${hud.level}: HARMONIC SURGE`, bx + 12, by + bh / 2);
      ctx.restore();
    } else if (hud.level === 1 || hud.guide.level1Completed) {
      const g = hud.guide;
      const steps = [
        { done: g.moved, label: 'Move & Jump (WASD / Arrows)' },
        { done: g.activatedNode, label: 'Adjust a Node (Click / Space)' },
        { done: g.collectedShard, label: 'Collect a Symmetry Shard' },
      ];
      const holdRatio = Math.min(1, g.safeHoldTime / g.safeHoldTarget);

      ctx.save();
      const gx = 14;
      const gy = 58;
      const gw = 236;
      const gh = g.level1Completed ? 42 : 118;

      ctx.fillStyle = 'rgba(12, 16, 34, 0.8)';
      ctx.strokeStyle = g.level1Completed ? 'rgba(52, 245, 168, 0.78)' : hud.anyUnstable ? 'rgba(255, 92, 119, 0.75)' : 'rgba(255, 209, 102, 0.48)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(gx, gy, gw, gh, 10);
      ctx.fill();
      ctx.stroke();

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';

      if (g.level1Completed) {
        ctx.fillStyle = '#34f5a8';
        ctx.font = '700 12px system-ui, -apple-system, sans-serif';
        ctx.fillText('★ LEVEL 1 COMPLETE! (+300)', gx + 12, gy + gh / 2);
      } else {
        ctx.fillStyle = '#ffd166';
        ctx.font = '700 10px system-ui, -apple-system, sans-serif';
        ctx.fillText('LEVEL 1 OBJECTIVES', gx + 12, gy + 15);

        ctx.font = '500 11px system-ui, -apple-system, sans-serif';
        steps.forEach((step, i) => {
          const sy = gy + 34 + i * 18;
          ctx.fillStyle = step.done ? '#34f5a8' : '#d8e0f7';
          ctx.fillText(`${step.done ? '✓' : '○'} ${step.label}`, gx + 12, sy);
        });

        // Safe-hold duration progress bar
        ctx.fillStyle = hud.anyUnstable ? '#ff99aa' : '#38f2ff';
        ctx.font = '700 10px system-ui, -apple-system, sans-serif';
        const holdLabel = `Hold Safe RPM: ${g.safeHoldTime.toFixed(1)} / ${g.safeHoldTarget}s`;
        ctx.fillText(holdLabel, gx + 12, gy + 92);

        const barX = gx + 12;
        const barY = gy + 104;
        const barW = gw - 24;
        const barH = 6;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.beginPath();
        ctx.roundRect(barX, barY, barW, barH, 3);
        ctx.fill();

        ctx.fillStyle = hud.anyUnstable ? '#ff5c77' : '#34f5a8';
        ctx.beginPath();
        ctx.roundRect(barX, barY, Math.max(0, barW * holdRatio), barH, 3);
        ctx.fill();
      }

      ctx.restore();
    }
  }

  /**
   * Updates game logic.
   * @param {number} dt - Delta time in seconds since the previous frame.
   */
  function update(dt) {
    state.elapsedTime += dt;
    state.screenShake = Math.max(0, state.screenShake - dt * 18);

    // Update particle sparks
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const pt = state.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 220 * dt;
      pt.life -= dt;
      if (pt.life <= 0) state.particles.splice(i, 1);
    }

    if (state.screen === 'playing') {
      updateTachometers(dt);
      updatePlayer(dt);
      updateHud(dt);
    }
  }

  /**
   * Clears and renders the current frame.
   */
  function render() {
    const { width, height } = state;
    const cx = width / 2;
    const cy = height / 2;
    const maxR = Math.hypot(cx, cy);

    ctx.save();
    if (state.screenShake > 0.1) {
      const sx = (Math.random() - 0.5) * state.screenShake * 2;
      const sy = (Math.random() - 0.5) * state.screenShake * 2;
      ctx.translate(sx, sy);
    }

    ctx.fillStyle = CONFIG.backgroundColor;
    ctx.fillRect(0, 0, width, height);

    renderStainedGlassBackground(cx, cy, maxR, state.elapsedTime);

    if (state.screen === 'playing') {
      renderGameEnvironment(cx, cy, state.elapsedTime);
      drawPlayer();

      // Draw glowing spark particles
      for (const pt of state.particles) {
        ctx.save();
        ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      drawHud();
    }

    ctx.restore();
  }

  /**
   * Main animation loop.
   * @param {number} timestamp
   */
  function gameLoop(timestamp) {
    if (!state.running) return;

    if (state.lastTimestamp === 0) {
      state.lastTimestamp = timestamp;
    }

    const rawDt = (timestamp - state.lastTimestamp) / 1000;
    const dt = Math.min(Math.max(rawDt, 0), CONFIG.maxDeltaTime);
    state.lastTimestamp = timestamp;

    update(dt);
    render();

    window.requestAnimationFrame(gameLoop);
  }

  /**
   * Initializes the game screen, UI bindings, and starts the loop.
   */
  function init() {
    resizeCanvas();
    bindUI();
    window.addEventListener('resize', resizeCanvas);

    state.running = true;
    state.lastTimestamp = 0;
    window.requestAnimationFrame(gameLoop);
  }

  init();
})();
