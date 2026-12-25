// Site-wide lazy singleton manager for <icexiv-viewport>.
// Keeps a single WebGPU Worker + WASM module + GPUDevice + 192 MB ResourceCache alive
// across Astro ClientRouter soft navigations.
//
// - Lazy: NEVER creates <icexiv-viewport> or imports SDK until first preview activation.
// - v0.7.0+ native path: probes `'keepAlive' in vp`, `vp.park()`, `vp.resume()`.
// - v0.6.3 compatibility bridge: guards `vp.dispose()` during reparenting/parking
//   because v0.6.3's `disconnectedCallback()` calls `this.dispose()` unconditionally
//   and lacks `connectedMoveCallback()`.
// - Parks inside `#icexiv-viewport-park` (`transition:persist`) with `pause()` + `hidden = true`
//   (0 RAF ticks / 0 GPU frames while parked on non-3D pages).
// - Self-healing: discards and recreates the singleton if WebGPU `deviceLoss` occurs.

export const PARK_HOST_ID = 'icexiv-viewport-park';

export function attachViewportKeepAlive(vp) {
  if (!vp) return { native: false, destroy: () => {} };
  if ('keepAlive' in vp) {
    try { vp.keepAlive = true; } catch {}
    return {
      native: true,
      destroy() {
        try { vp.keepAlive = false; } catch {}
        if (typeof vp.dispose === 'function') vp.dispose();
      },
    };
  }
  if (typeof vp.dispose !== 'function') {
    // Compatible with minimal test mocks that do not implement dispose().
    return { native: false, destroy: () => {} };
  }
  const rawDispose = vp.dispose.bind(vp);
  let allowDispose = false;
  vp.dispose = function guardedSingletonDispose() {
    if (!allowDispose) return;
    return rawDispose();
  };
  return {
    native: false,
    destroy() {
      allowDispose = true;
      try { rawDispose(); } finally { allowDispose = false; }
    },
  };
}

export function probeViewportCapabilities(vp) {
  return {
    keepAlive: Boolean(vp && 'keepAlive' in vp),
    park: typeof vp?.park === 'function',
    resume: typeof vp?.resume === 'function',
    setEquipmentStain: typeof vp?.setEquipmentStain === 'function',
    setEquipmentStains: typeof vp?.setEquipmentStains === 'function',
    setActorEquipmentSlot: typeof vp?.setActorEquipmentSlot === 'function',
  };
}

export function createViewportSingletonManager({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  createElement = () => doc.createElement('icexiv-viewport'),
} = {}) {
  let viewport = null;
  let keepAlive = null;
  let activeOwner = null;
  let deviceLost = false;
  let createCount = 0;
  let lifecycleBound = false;

  function ensureParkHost() {
    if (!doc) return null;
    let park = doc.getElementById(PARK_HOST_ID);
    if (!park && doc.body) {
      park = doc.createElement('div');
      park.id = PARK_HOST_ID;
      park.hidden = true;
      park.setAttribute('aria-hidden', 'true');
      doc.body.append(park);
    }
    return park;
  }

  function bindGlobalLifecycle() {
    if (lifecycleBound) return;
    lifecycleBound = true;
    doc?.addEventListener?.('astro:before-swap', () => {
      parkActive();
    });
    win?.addEventListener?.('pagehide', event => {
      if (!event?.persisted) destroy();
    });
  }

  function markDeviceLost() {
    deviceLost = true;
  }

  function destroy() {
    const owner = activeOwner;
    activeOwner = null;
    if (owner) {
      try { owner.onRelease?.(); } catch {}
    }
    if (viewport) {
      try { keepAlive?.destroy(); } catch {}
      try { viewport.remove?.(); } catch {}
    }
    viewport = null;
    keepAlive = null;
    deviceLost = false;
  }

  function park(vp = viewport) {
    if (!vp || vp !== viewport) return;
    try { vp.pause?.(); } catch {}
    if (typeof vp.park === 'function') {
      try {
        const maybePromise = vp.park();
        maybePromise?.catch?.(() => {});
      } catch {}
    }
    vp.hidden = true;
    const parkHost = ensureParkHost();
    if (parkHost && vp.parentNode !== parkHost) {
      parkHost.append(vp);
    }
  }

  function parkActive() {
    const owner = activeOwner;
    activeOwner = null;
    if (owner) {
      try { owner.onRelease?.(); } catch {}
    }
    if (viewport) park(viewport);
  }

  async function resetPerSceneTransientState(vp) {
    // Clear scene-specific optics (wetness/output/ao) while keeping user's qualityTier & MSAA.
    if (vp && typeof vp.frameOptions === 'object' && vp.frameOptions !== null) {
      const preserved = {};
      if (vp.frameOptions.qualityTier !== undefined) preserved.qualityTier = vp.frameOptions.qualityTier;
      try { vp.frameOptions = preserved; } catch {}
    }
    // Reset customized studio background/lighting/probe back to studio default for the new page.
    if (typeof vp?.resetSceneEnvironment === 'function') {
      try {
        const env = vp.getSceneEnvironment?.();
        const isDefaultStudio = env?.background?.mode === 'studio'
          && (env?.lighting?.yaw ?? 0) === 0
          && (env?.lighting?.key ?? 1) === 1
          && (env?.lighting?.ambient ?? 1) === 1
          && (!env?.probe?.mode || env.probe.mode === 'procedural');
        if (!isDefaultStudio) await vp.resetSceneEnvironment();
      } catch {}
    }
  }

  async function acquire({ stageEl, onRelease } = {}) {
    bindGlobalLifecycle();

    // Release any previous shell currently holding the singleton.
    if (activeOwner) {
      const prev = activeOwner;
      activeOwner = null;
      try { prev.onRelease?.(); } catch {}
    }

    // Self-heal if previous session experienced WebGPU device loss.
    if (viewport && deviceLost) {
      destroy();
    }

    let reused = false;
    if (!viewport) {
      viewport = createElement();
      createCount++;
      keepAlive = attachViewportKeepAlive(viewport);
      deviceLost = false;
    } else {
      reused = true;
    }

    activeOwner = { stageEl, onRelease };
    viewport.hidden = false;
    if (stageEl && viewport.parentNode !== stageEl) {
      stageEl.prepend(viewport);
    }
    if (reused) {
      if (typeof viewport.resume === 'function') {
        try { await viewport.resume(); } catch {}
      }
      await resetPerSceneTransientState(viewport);
    }

    return {
      viewport,
      reused,
      capabilities: probeViewportCapabilities(viewport),
      release: () => {
        if (activeOwner?.onRelease === onRelease) activeOwner = null;
        if (viewport) park(viewport);
      },
    };
  }

  return {
    acquire,
    park,
    parkActive,
    destroy,
    markDeviceLost,
    getViewport: () => viewport,
    getStats: () => ({
      active: Boolean(activeOwner),
      hasViewport: Boolean(viewport),
      parked: Boolean(viewport && viewport.hidden),
      createCount,
      deviceLost,
      nativeKeepAlive: Boolean(keepAlive?.native),
    }),
  };
}

let defaultManager = null;

export function getViewportSingletonManager() {
  if (!defaultManager) {
    defaultManager = createViewportSingletonManager();
  }
  return defaultManager;
}

export function acquireSingletonViewport(options) {
  return getViewportSingletonManager().acquire(options);
}

export function parkSingletonViewport(vp) {
  return getViewportSingletonManager().park(vp);
}

export function markSingletonDeviceLost() {
  return getViewportSingletonManager().markDeviceLost();
}

export function _resetViewportSingletonForTests() {
  defaultManager?.destroy();
  defaultManager = null;
}
