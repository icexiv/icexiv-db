document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const trigger = event.target instanceof Element ? event.target.closest('[data-map-trigger]') : null;
  if (!(trigger instanceof HTMLElement)) return;

  const mapId = Number(trigger.dataset.mapId);
  if (!Number.isSafeInteger(mapId) || mapId <= 0) return;
  event.preventDefault();

  let pins = [];
  let activeIndex = 0;
  if (trigger.dataset.mapPins) {
    try {
      const parsed = JSON.parse(trigger.dataset.mapPins);
      if (Array.isArray(parsed) && parsed.length) {
        pins = parsed.map(p => ({
          label: String(p.label ?? ''),
          x: Number(p.x),
          y: Number(p.y),
          place: String(p.place ?? trigger.dataset.mapPlace ?? ''),
          note: String(p.note ?? ''),
        })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y));
        activeIndex = Number(trigger.dataset.mapActive ?? 0) || 0;
      }
    } catch {
      pins = [];
    }
  }
  if (!pins.length) {
    const x = Number(trigger.dataset.mapX);
    const y = Number(trigger.dataset.mapY);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    pins = [{
      label: trigger.dataset.mapLabel || '',
      x,
      y,
      place: trigger.dataset.mapPlace || '',
      note: trigger.dataset.mapNote || '',
    }];
  }

  import('./map-dialog.js').then(({ openMapDialog }) => {
    openMapDialog({
      mapId,
      pins,
      activeIndex,
      fallbackPlace: trigger.dataset.mapPlace || '',
    });
  });
});
