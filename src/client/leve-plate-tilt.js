// Smooth damped 3D parallax tilt and restrained metallic sheen for LevePlate tarot cards.
// Activates only for fine mouse pointers and respects prefers-reduced-motion: reduce.

export const MAX_TILT_DEG = 11;
export const SHADOW_OFFSET_X = 7;
export const SHADOW_OFFSET_Y = 6;
export const TRACK_DAMPING = 13;
export const REST_DAMPING = 8.5;

const REST_TARGET = Object.freeze({
  rx: 0,
  ry: 0,
  glareX: 50,
  glareY: 34,
  glareAngle: 128,
  active: 0,
});

function clamp(value, min, max) {
  return value < min ? min : value > max ? max : value;
}

/**
 * Compute target 3D tilt, glare coordinates, and specular angle from a pointer
 * position inside a bounding rect.
 */
export function computeTiltTarget(clientX, clientY, rect, maxDeg = MAX_TILT_DEG) {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return { ...REST_TARGET };
  }
  const px = clamp((clientX - rect.left) / rect.width, 0, 1);
  const py = clamp((clientY - rect.top) / rect.height, 0, 1);
  const nx = px * 2 - 1; // -1 (left) .. +1 (right)
  const ny = py * 2 - 1; // -1 (top)  .. +1 (bottom)
  return {
    // Normal tilts toward the pointer so specular highlight and drop-shadow stay physically coherent.
    rx: (-ny * maxDeg) || 0,
    ry: (nx * maxDeg) || 0,
    glareX: px * 100,
    glareY: py * 100,
    glareAngle: 128 + nx * 24 - ny * 12,
    active: 1,
  };
}

/**
 * Frame-rate independent exponential damping step from current state toward target.
 */
export function stepTiltState(current, target, dtSec) {
  const dt = clamp(Number.isFinite(dtSec) ? dtSec : 1 / 60, 0, 0.05);
  const lambda = target.active > 0 ? TRACK_DAMPING : REST_DAMPING;
  const alpha = 1 - Math.exp(-lambda * dt);
  return {
    rx: current.rx + (target.rx - current.rx) * alpha,
    ry: current.ry + (target.ry - current.ry) * alpha,
    glareX: current.glareX + (target.glareX - current.glareX) * alpha,
    glareY: current.glareY + (target.glareY - current.glareY) * alpha,
    glareAngle: current.glareAngle + (target.glareAngle - current.glareAngle) * alpha,
    active: current.active + (target.active - current.active) * alpha,
  };
}

export function isTiltSettled(current, target) {
  return (
    Math.abs(current.rx - target.rx) < 0.015 &&
    Math.abs(current.ry - target.ry) < 0.015 &&
    Math.abs(current.glareX - target.glareX) < 0.08 &&
    Math.abs(current.glareY - target.glareY) < 0.08 &&
    Math.abs(current.glareAngle - target.glareAngle) < 0.1 &&
    Math.abs(current.active - target.active) < 0.005
  );
}

function applyTiltVars(plate, state, maxDeg = MAX_TILT_DEG) {
  const normX = maxDeg > 0 ? state.ry / maxDeg : 0;
  const normY = maxDeg > 0 ? -state.rx / maxDeg : 0;
  const shadowX = (-normX * SHADOW_OFFSET_X) || 0;
  const shadowY = (-normY * SHADOW_OFFSET_Y) || 0;

  plate.style.setProperty('--tilt-rx', `${state.rx.toFixed(3)}deg`);
  plate.style.setProperty('--tilt-ry', `${state.ry.toFixed(3)}deg`);
  plate.style.setProperty('--tilt-glare-x', `${state.glareX.toFixed(2)}%`);
  plate.style.setProperty('--tilt-glare-y', `${state.glareY.toFixed(2)}%`);
  plate.style.setProperty('--tilt-glare-angle', `${state.glareAngle.toFixed(2)}deg`);
  plate.style.setProperty('--tilt-active', state.active.toFixed(4));
  plate.style.setProperty('--tilt-shadow-x', `${shadowX.toFixed(2)}px`);
  plate.style.setProperty('--tilt-shadow-y', `${shadowY.toFixed(2)}px`);
}

function resetTiltVars(plate) {
  applyTiltVars(plate, REST_TARGET);
  delete plate.dataset.tilting;
}

export function initLevePlateTilt(plate, win = typeof window !== 'undefined' ? window : null) {
  if (!plate || !win || plate.dataset.tiltBound === 'true') return () => {};
  plate.dataset.tiltBound = 'true';

  const reducedMotionQuery = typeof win.matchMedia === 'function'
    ? win.matchMedia('(prefers-reduced-motion: reduce)')
    : null;
  const finePointerQuery = typeof win.matchMedia === 'function'
    ? win.matchMedia('(pointer: fine)')
    : null;

  let current = { ...REST_TARGET };
  let target = { ...REST_TARGET };
  let rafId = 0;
  let lastTime = 0;

  const isDisabled = () =>
    Boolean(reducedMotionQuery?.matches) ||
    (finePointerQuery ? !finePointerQuery.matches : false);

  const stopLoop = () => {
    if (rafId) {
      win.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTime = 0;
  };

  const tick = (now) => {
    const dt = lastTime > 0 ? (now - lastTime) / 1000 : 1 / 60;
    lastTime = now;

    if (isDisabled()) {
      stopLoop();
      current = { ...REST_TARGET };
      target = { ...REST_TARGET };
      resetTiltVars(plate);
      return;
    }

    current = stepTiltState(current, target, dt);
    if (isTiltSettled(current, target)) {
      current = { ...target };
      applyTiltVars(plate, current);
      stopLoop();
      if (target.active === 0) {
        delete plate.dataset.tilting;
      }
      return;
    }

    applyTiltVars(plate, current);
    rafId = win.requestAnimationFrame(tick);
  };

  const startLoop = () => {
    if (rafId) return;
    plate.dataset.tilting = 'true';
    lastTime = 0;
    rafId = win.requestAnimationFrame(tick);
  };

  const isMousePointer = (event) =>
    event.pointerType === 'mouse' && !isDisabled();

  const updateFromPointer = (event) => {
    if (!isMousePointer(event)) return;
    // Measure the outer stage/figure rect (not the 3D-rotated canvas) to avoid feedback jitter.
    const rect = plate.getBoundingClientRect();
    target = computeTiltTarget(event.clientX, event.clientY, rect);
    startLoop();
  };

  const returnToRest = () => {
    if (target.active === 0 && current.active === 0 && current.rx === 0 && current.ry === 0) {
      return;
    }
    target = { ...REST_TARGET };
    if (isDisabled()) {
      stopLoop();
      current = { ...REST_TARGET };
      resetTiltVars(plate);
      return;
    }
    startLoop();
  };

  const onReducedMotionChange = () => {
    if (isDisabled()) {
      stopLoop();
      current = { ...REST_TARGET };
      target = { ...REST_TARGET };
      resetTiltVars(plate);
    }
  };

  resetTiltVars(plate);

  plate.addEventListener('pointerenter', updateFromPointer);
  plate.addEventListener('pointermove', updateFromPointer);
  plate.addEventListener('pointerleave', returnToRest);
  plate.addEventListener('pointercancel', returnToRest);
  win.addEventListener('blur', returnToRest);
  reducedMotionQuery?.addEventListener?.('change', onReducedMotionChange);
  finePointerQuery?.addEventListener?.('change', onReducedMotionChange);

  return () => {
    stopLoop();
    plate.removeEventListener('pointerenter', updateFromPointer);
    plate.removeEventListener('pointermove', updateFromPointer);
    plate.removeEventListener('pointerleave', returnToRest);
    plate.removeEventListener('pointercancel', returnToRest);
    win.removeEventListener('blur', returnToRest);
    reducedMotionQuery?.removeEventListener?.('change', onReducedMotionChange);
    finePointerQuery?.removeEventListener?.('change', onReducedMotionChange);
    delete plate.dataset.tiltBound;
    resetTiltVars(plate);
  };
}

import { onPageMount } from './page-lifecycle.js';

export function initAllLevePlates(root = typeof document !== 'undefined' ? document : null) {
  if (!root) return () => {};
  const disposers = [];
  for (const plate of root.querySelectorAll('[data-leve-plate-tilt]')) {
    disposers.push(initLevePlateTilt(plate));
  }
  return () => {
    for (const dispose of disposers) dispose();
  };
}

if (typeof document !== 'undefined') {
  onPageMount(() => initAllLevePlates(document));
}
