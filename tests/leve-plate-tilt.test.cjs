// Unit tests for LevePlate 3D parallax tilt math, damping convergence, and pointer/reduced-motion guards.
const assert = require('node:assert/strict');
const { test } = require('node:test');

const tiltPromise = import('../src/client/leve-plate-tilt.js');

test('computeTiltTarget maps corners symmetrically and clamps out-of-bounds coordinates', async () => {
  const { computeTiltTarget, MAX_TILT_DEG } = await tiltPromise;
  const rect = { left: 100, top: 200, width: 200, height: 320 };

  const topLeft = computeTiltTarget(100, 200, rect);
  assert.equal(topLeft.rx, MAX_TILT_DEG);
  assert.equal(topLeft.ry, -MAX_TILT_DEG);
  assert.equal(topLeft.glareX, 0);
  assert.equal(topLeft.glareY, 0);
  assert.equal(topLeft.active, 1);

  const bottomRight = computeTiltTarget(300, 520, rect);
  assert.equal(bottomRight.rx, -MAX_TILT_DEG);
  assert.equal(bottomRight.ry, MAX_TILT_DEG);
  assert.equal(bottomRight.glareX, 100);
  assert.equal(bottomRight.glareY, 100);
  assert.equal(bottomRight.active, 1);

  const center = computeTiltTarget(200, 360, rect);
  assert.equal(center.rx, 0);
  assert.equal(center.ry, 0);
  assert.equal(center.glareX, 50);
  assert.equal(center.glareY, 50);

  const clamped = computeTiltTarget(-500, 9999, rect);
  assert.equal(clamped.rx, -MAX_TILT_DEG);
  assert.equal(clamped.ry, -MAX_TILT_DEG);
  assert.equal(clamped.glareX, 0);
  assert.equal(clamped.glareY, 100);
});

test('stepTiltState converges smoothly and settles to rest without oscillation', async () => {
  const { computeTiltTarget, stepTiltState, isTiltSettled } = await tiltPromise;
  const rect = { left: 0, top: 0, width: 224, height: 358 };
  const target = computeTiltTarget(12, 18, rect);

  let state = { rx: 0, ry: 0, glareX: 50, glareY: 34, glareAngle: 128, active: 0 };
  let frames = 0;
  while (!isTiltSettled(state, target) && frames < 180) {
    state = stepTiltState(state, target, 1 / 60);
    frames += 1;
  }
  assert.ok(frames > 5 && frames < 120, `expected smooth convergence in 6..119 frames, got ${frames}`);
  assert.ok(isTiltSettled(state, target));

  const rest = { rx: 0, ry: 0, glareX: 50, glareY: 34, glareAngle: 128, active: 0 };
  let restFrames = 0;
  while (!isTiltSettled(state, rest) && restFrames < 200) {
    state = stepTiltState(state, rest, 1 / 60);
    restFrames += 1;
  }
  assert.ok(restFrames > 5 && restFrames < 150, `expected smooth rest in 6..149 frames, got ${restFrames}`);
  assert.ok(isTiltSettled(state, rest));
});

test('initLevePlateTilt ignores touch pointers, stops rAF at rest, and honors prefers-reduced-motion', async () => {
  const { initLevePlateTilt } = await tiltPromise;

  function makeMockEnv({ reducedMotion = false, finePointer = true } = {}) {
    const vars = new Map();
    const listeners = new Map();
    const winListeners = new Map();
    const mqListeners = { reduced: [], fine: [] };
    const mqState = { reduced: reducedMotion, fine: finePointer };
    let nextRafId = 1;
    const rafQueue = new Map();

    const plate = {
      dataset: {},
      style: {
        setProperty(k, v) { vars.set(k, String(v)); },
        getPropertyValue(k) { return vars.get(k) ?? ''; },
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 200, height: 320 }),
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
      dispatch(type, evt = {}) {
        for (const fn of listeners.get(type) ?? []) fn(evt);
      },
    };

    const win = {
      matchMedia(query) {
        const isReduced = query.includes('prefers-reduced-motion');
        const key = isReduced ? 'reduced' : 'fine';
        return {
          get matches() { return mqState[key]; },
          addEventListener(_t, fn) { mqListeners[key].push(fn); },
          removeEventListener(_t, fn) {
            const idx = mqListeners[key].indexOf(fn);
            if (idx >= 0) mqListeners[key].splice(idx, 1);
          },
        };
      },
      addEventListener(type, fn) {
        if (!winListeners.has(type)) winListeners.set(type, new Set());
        winListeners.get(type).add(fn);
      },
      removeEventListener(type, fn) { winListeners.get(type)?.delete(fn); },
      requestAnimationFrame(cb) {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      },
      cancelAnimationFrame(id) { rafQueue.delete(id); },
    };

    let clock = 0;
    const drainRaf = (maxSteps = 180) => {
      let ran = 0;
      while (rafQueue.size > 0 && ran < maxSteps) {
        const [[id, cb]] = rafQueue.entries();
        rafQueue.delete(id);
        clock += 16.67;
        cb(clock);
        ran += 1;
      }
      return ran;
    };

    return { plate, win, vars, rafQueue, mqState, mqListeners, drainRaf };
  }

  // 1. Touch events do not trigger tilt; mouse events tilt and cleanly stop rAF after leave
  const env = makeMockEnv();
  const cleanup = initLevePlateTilt(env.plate, env.win);
  env.plate.dispatch('pointermove', { pointerType: 'touch', clientX: 10, clientY: 10 });
  assert.equal(env.rafQueue.size, 0);
  assert.equal(env.vars.get('--tilt-rx'), '0.000deg');

  env.plate.dispatch('pointermove', { pointerType: 'mouse', clientX: 10, clientY: 10 });
  assert.equal(env.rafQueue.size, 1);
  assert.equal(env.plate.dataset.tilting, 'true');
  const activeFrames = env.drainRaf();
  assert.ok(activeFrames > 0);
  assert.equal(env.rafQueue.size, 0, 'rAF must stop once settled on target');
  assert.ok(parseFloat(env.vars.get('--tilt-rx')) > 8);
  assert.ok(parseFloat(env.vars.get('--tilt-ry')) < -8);

  env.plate.dispatch('pointerleave', { pointerType: 'mouse' });
  assert.equal(env.rafQueue.size, 1);
  env.drainRaf();
  assert.equal(env.rafQueue.size, 0, 'rAF must stop once settled at rest');
  assert.equal(env.vars.get('--tilt-rx'), '0.000deg');
  assert.equal(env.vars.get('--tilt-ry'), '0.000deg');
  assert.equal(env.vars.get('--tilt-active'), '0.0000');
  assert.equal(env.plate.dataset.tilting, undefined);

  // Mid-hover toggle of prefers-reduced-motion resets immediately
  env.plate.dispatch('pointermove', { pointerType: 'mouse', clientX: 180, clientY: 290 });
  env.drainRaf(5);
  assert.ok(parseFloat(env.vars.get('--tilt-ry')) > 0);
  env.mqState.reduced = true;
  for (const fn of env.mqListeners.reduced) fn();
  assert.equal(env.rafQueue.size, 0);
  assert.equal(env.vars.get('--tilt-rx'), '0.000deg');
  assert.equal(env.vars.get('--tilt-ry'), '0.000deg');
  cleanup();

  // 2. Reduced motion active from start never schedules rAF
  const rmEnv = makeMockEnv({ reducedMotion: true });
  const rmCleanup = initLevePlateTilt(rmEnv.plate, rmEnv.win);
  rmEnv.plate.dispatch('pointermove', { pointerType: 'mouse', clientX: 10, clientY: 10 });
  assert.equal(rmEnv.rafQueue.size, 0);
  assert.equal(rmEnv.vars.get('--tilt-rx'), '0.000deg');
  rmCleanup();
});
