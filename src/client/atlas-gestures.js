// Unified desktop mouse + mobile multi-touch gesture handler for 2D atlas canvases.
// Supports:
//   - Single-finger / primary-mouse pan
//   - Two-finger pinch-to-zoom anchored at midpoint + simultaneous two-finger pan
//   - Seamless transition when lifting one finger during pinch back to single-finger pan
//   - Tap / click detection with touch-aware movement threshold (distinguishes tap from pan)
//   - Desktop hover tracking (disabled for touch pointers)

const MOUSE_TAP_THRESHOLD = 5;
const TOUCH_TAP_THRESHOLD = 9;
const MIN_PINCH_DISTANCE = 4;

export function attachAtlasGestures(canvas, {
  onInteractionStart,
  onPan,
  onZoomAt,
  onTap,
  onHover,
  onLeave,
}) {
  const pointers = new Map();
  let gesture = null;

  function firstTwoPointers() {
    const iter = pointers.values();
    return [iter.next().value, iter.next().value];
  }

  function startPinch() {
    const [p1, p2] = firstTwoPointers();
    if (!p1 || !p2) return;
    const midX = (p1.clientX + p2.clientX) / 2;
    const midY = (p1.clientY + p2.clientY) / 2;
    const dist = Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);
    gesture = {
      mode: 'pinch',
      lastMidX: midX,
      lastMidY: midY,
      lastDist: Math.max(dist, 1),
      hadMultiTouch: true,
    };
  }

  function safeCapture(pointerId) {
    try {
      canvas.setPointerCapture(pointerId);
    } catch {
      // Synthetic or already-released pointers can throw NotFoundError.
    }
  }

  function safeRelease(pointerId) {
    try {
      if (canvas.hasPointerCapture?.(pointerId)) {
        canvas.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignore if capture was already released.
    }
  }

  canvas.addEventListener('pointerdown', event => {
    const pointerType = event.pointerType || 'mouse';
    if (pointerType === 'mouse' && event.button !== 0) return;

    onInteractionStart?.();
    safeCapture(event.pointerId);
    pointers.set(event.pointerId, {
      clientX: event.clientX,
      clientY: event.clientY,
      pointerType,
    });

    if (pointers.size === 1) {
      gesture = {
        mode: 'pan',
        pointerId: event.pointerId,
        pointerType,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        distance: 0,
        hadMultiTouch: false,
      };
      canvas.classList.add('is-dragging');
    } else if (pointers.size >= 2) {
      startPinch();
      canvas.classList.add('is-dragging');
    }
  });

  canvas.addEventListener('pointermove', event => {
    const rect = canvas.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;

    if (pointers.has(event.pointerId)) {
      const prev = pointers.get(event.pointerId);
      pointers.set(event.pointerId, {
        clientX: event.clientX,
        clientY: event.clientY,
        pointerType: event.pointerType || prev.pointerType || 'mouse',
      });
    }

    if (pointers.size >= 2 && gesture?.mode === 'pinch') {
      const [p1, p2] = firstTwoPointers();
      if (!p1 || !p2) return;
      const midX = (p1.clientX + p2.clientX) / 2;
      const midY = (p1.clientY + p2.clientY) / 2;
      const dist = Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);

      const dx = midX - gesture.lastMidX;
      const dy = midY - gesture.lastMidY;
      if (dx !== 0 || dy !== 0) onPan(dx, dy);

      if (gesture.lastDist >= MIN_PINCH_DISTANCE && dist >= MIN_PINCH_DISTANCE) {
        const factor = dist / gesture.lastDist;
        if (Math.abs(factor - 1) > 1e-4) {
          onZoomAt(factor, midX - rect.left, midY - rect.top);
        }
      }

      gesture.lastMidX = midX;
      gesture.lastMidY = midY;
      gesture.lastDist = Math.max(dist, 1);
      return;
    }

    if (pointers.size === 1 && gesture?.mode === 'pan' && event.pointerId === gesture.pointerId) {
      const dx = event.clientX - gesture.lastX;
      const dy = event.clientY - gesture.lastY;
      gesture.distance += Math.hypot(dx, dy);
      gesture.lastX = event.clientX;
      gesture.lastY = event.clientY;
      if (dx !== 0 || dy !== 0) onPan(dx, dy);
      return;
    }

    if (pointers.size === 0 && (event.pointerType || 'mouse') !== 'touch') {
      onHover?.(x, y);
    }
  });

  function finishPointer(event, cancelled) {
    if (!pointers.has(event.pointerId)) return;
    pointers.delete(event.pointerId);
    safeRelease(event.pointerId);

    if (pointers.size >= 2) {
      startPinch();
      return;
    }

    if (pointers.size === 1) {
      const [remId, rem] = pointers.entries().next().value;
      gesture = {
        mode: 'pan',
        pointerId: remId,
        pointerType: rem.pointerType,
        startX: rem.clientX,
        startY: rem.clientY,
        lastX: rem.clientX,
        lastY: rem.clientY,
        distance: Infinity,
        hadMultiTouch: true,
      };
      return;
    }

    const finished = gesture;
    gesture = null;
    canvas.classList.remove('is-dragging');

    if (cancelled || !finished || finished.mode !== 'pan' || finished.hadMultiTouch) return;
    const threshold = finished.pointerType === 'touch' ? TOUCH_TAP_THRESHOLD : MOUSE_TAP_THRESHOLD;
    const netDist = Math.hypot(event.clientX - finished.startX, event.clientY - finished.startY);
    if (netDist <= threshold && finished.distance <= threshold * 1.6) {
      const rect = canvas.getBoundingClientRect();
      onTap?.(event.clientX - rect.left, event.clientY - rect.top, finished.pointerType);
    }
  }

  canvas.addEventListener('pointerup', event => finishPointer(event, false));
  canvas.addEventListener('pointercancel', event => finishPointer(event, true));
  canvas.addEventListener('pointerleave', () => {
    if (pointers.size > 0) return;
    onLeave?.();
  });

  // Prevent browser page scroll / pull-to-refresh / Safari pinch-zoom on the canvas.
  canvas.addEventListener('touchmove', event => {
    if (event.cancelable) event.preventDefault();
  }, { passive: false });
  canvas.addEventListener('gesturestart', event => event.preventDefault(), { passive: false });
  canvas.addEventListener('gesturechange', event => event.preventDefault(), { passive: false });
}
