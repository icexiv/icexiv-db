import GameActions from './elements/item-actions.js';
import GameRecipePanel from './elements/recipe-panel.js';
import GameRecipeTabs from './elements/recipe-tabs.js';
import GameRelationPanel from './elements/relation-panel.js';
import GamePreview from './elements/preview.js';

customElements.define('db-item-actions', GameActions);
customElements.define('db-recipe-panel', GameRecipePanel);
customElements.define('db-recipe-tabs', GameRecipeTabs);
customElements.define('db-relation-panel', GameRelationPanel);
customElements.define('db-preview', GamePreview);

const audio = document.querySelector('#orchestrion-player');
audio?.addEventListener('error', () => { document.querySelector('#orchestrion-error').hidden = false; });
const kit = document.querySelector('.portrait-kit');
if (kit?.querySelector('.portrait-open') && typeof HTMLDialogElement !== 'undefined') {
  import('./portrait-lightbox.js').then(({initPortraitLightbox}) => initPortraitLightbox(kit));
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
