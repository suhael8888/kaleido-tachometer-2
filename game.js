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
  const glowToggle = document.getElementById('glowToggle');
  const motionToggle = document.getElementById('motionToggle');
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
   * Switches between the main menu and the game screen.
   * @param {'menu' | 'playing'} screen
   */
  function setScreen(screen) {
    state.screen = screen;
    hideAllPanels();

    if (screen === 'playing') {
      mainMenu?.classList.add('is-hidden');
      gameHud?.classList.remove('is-hidden');
    } else {
      mainMenu?.classList.remove('is-hidden');
      gameHud?.classList.add('is-hidden');
    }
  }

  /**
   * Wires up menu and navigation button interactions.
   */
  function bindUI() {
    playBtn?.addEventListener('click', () => setScreen('playing'));
    backToMenuBtn?.addEventListener('click', () => setScreen('menu'));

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
   * Renders a minimal placeholder when the user clicks Play (ready for Phase 3 gameplay).
   */
  function renderPlayingPlaceholder(cx, cy) {
    ctx.save();
    ctx.fillStyle = 'rgba(10, 14, 30, 0.65)';
    ctx.strokeStyle = 'rgba(56, 242, 255, 0.55)';
    ctx.lineWidth = 2;

    const w = 340;
    const h = 92;
    ctx.beginPath();
    ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 16);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f8faff';
    ctx.font = '700 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('GAME SCREEN READY', cx, cy - 12);

    ctx.fillStyle = '#c2cce8';
    ctx.font = '400 13px system-ui, -apple-system, sans-serif';
    ctx.fillText('Phase 3 gameplay will render here.', cx, cy + 16);
    ctx.restore();
  }

  /**
   * Updates game logic.
   * @param {number} dt - Delta time in seconds since the previous frame.
   */
  function update(dt) {
    state.elapsedTime += dt;
  }

  /**
   * Clears and renders the current frame.
   */
  function render() {
    const { width, height } = state;
    const cx = width / 2;
    const cy = height / 2;
    const maxR = Math.hypot(cx, cy);

    ctx.fillStyle = CONFIG.backgroundColor;
    ctx.fillRect(0, 0, width, height);

    renderStainedGlassBackground(cx, cy, maxR, state.elapsedTime);

    if (state.screen === 'playing') {
      renderPlayingPlaceholder(cx, cy);
    }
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
