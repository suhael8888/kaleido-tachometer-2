(() => {
  'use strict';

  /**
   * Core configuration for the game screen and loop.
   */
  const CONFIG = {
    logicalWidth: 960,
    logicalHeight: 540,
    backgroundColor: '#0f1320',
    maxDeltaTime: 0.05, // seconds
  };

  /**
   * Central game state.
   */
  const state = {
    running: false,
    lastTimestamp: 0,
    elapsedTime: 0,
    width: CONFIG.logicalWidth,
    height: CONFIG.logicalHeight,
    dpr: 1,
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

  /**
   * Configures the canvas internal resolution for crisp HiDPI rendering
   * while keeping drawing coordinates scaled to the container's CSS size.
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

    // Clear background
    ctx.fillStyle = CONFIG.backgroundColor;
    ctx.fillRect(0, 0, width, height);

    // Subtle calibration crosshair and center ring to verify canvas setup
    const cx = width / 2;
    const cy = height / 2;
    const radius = Math.min(width, height) * 0.22;

    ctx.save();
    ctx.strokeStyle = 'rgba(94, 234, 212, 0.25)';
    ctx.lineWidth = 1.5;

    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx - radius * 1.2, cy);
    ctx.lineTo(cx + radius * 1.2, cy);
    ctx.moveTo(cx, cy - radius * 1.2);
    ctx.lineTo(cx, cy + radius * 1.2);
    ctx.stroke();

    // Status label
    ctx.fillStyle = '#eef2ff';
    ctx.font = '600 18px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('CANVAS INITIALIZED', cx, cy - 8);

    ctx.fillStyle = '#8b95b5';
    ctx.font = '400 13px system-ui, -apple-system, sans-serif';
    ctx.fillText(`${Math.round(width)} × ${Math.round(height)} (${state.dpr}x DPR)`, cx, cy + 16);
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
   * Initializes the game screen and starts the loop.
   */
  function init() {
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    state.running = true;
    state.lastTimestamp = 0;
    window.requestAnimationFrame(gameLoop);
  }

  init();
})();
