// Single runtime asset resolver: maps per-kind game-assets bases to URLs.
// Expects #site-assets JSON: { icons, portraits, orchestrion, index, blobs, vfsRoot? }.
let cached;

function defaultRoot() {
  return globalThis.location?.href || 'http://localhost/';
}

export function siteAssets() {
  if (cached !== undefined) return cached;
  const node = typeof document !== 'undefined' ? document.querySelector('#site-assets') : null;
  cached = node ? JSON.parse(node.textContent) : null;
  return cached;
}

export function resetSiteAssetsCache() {
  cached = undefined;
}

export function resolveAsset(logicalPath, assetRoot, assetsOverride) {
  if (!logicalPath) return '';
  if (/^https?:\/\//.test(logicalPath)) return logicalPath;
  const root = assetRoot || defaultRoot();
  if (logicalPath.startsWith('/')) {
    return new URL(logicalPath.replace(/^\/+/, ''), root).href;
  }
  const assets = assetsOverride ?? siteAssets();
  if (!assets) return '';
  const slash = logicalPath.indexOf('/');
  if (slash <= 0) return '';
  const kind = logicalPath.slice(0, slash);
  const rest = logicalPath.slice(slash + 1);
  const base = assets[kind];
  if (!base) return '';
  if (base.startsWith('/')) {
    return new URL(`${base}/${rest}`, root).href;
  }
  return `${base}/${rest}`;
}

export function iconUrl(icon, assetRoot) {
  const root = assetRoot || defaultRoot();
  const placeholder = new URL('icon-placeholder.svg', root).href;
  if (!icon) return placeholder;
  if (typeof icon === 'string') return new URL(icon.replace(/^\//, ''), root).href;
  return resolveAsset(`icons/${icon}.webp`, root) || placeholder;
}

export function portraitUrl(image, assetRoot) {
  const root = assetRoot || defaultRoot();
  if (!image) return '';
  if (typeof image === 'string') return new URL(image.replace(/^\//, ''), root).href;
  return resolveAsset(`portraits/${image}.webp`, root);
}

export function mapUrl(texId, assetRoot) {
  const root = assetRoot || defaultRoot();
  if (!texId) return '';
  const flat = String(texId).replaceAll('/', '_');
  return resolveAsset(`maps/${flat}.webp`, root);
}
