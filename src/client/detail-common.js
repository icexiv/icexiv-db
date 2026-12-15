import GamePreview from './elements/preview.js';

if (!customElements.get('db-preview')) {
  customElements.define('db-preview', GamePreview);
}

const copiedTimers = new WeakMap();
document.addEventListener('click', event => {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = event.target instanceof Element ? event.target.closest('a.heading-anchor') : null;
  if (!(target instanceof HTMLAnchorElement)) return;
  const href = target.getAttribute('href');
  if (!href || !href.startsWith('#')) return;
  const url = new URL(href, window.location.href).href;
  const markCopied = () => {
    target.dataset.copied = '已复制';
    clearTimeout(copiedTimers.get(target));
    copiedTimers.set(target, setTimeout(() => { delete target.dataset.copied; }, 1800));
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(url).then(markCopied).catch(() => {});
  }
});
