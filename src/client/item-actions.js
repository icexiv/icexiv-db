import GameActions from './elements/item-actions.js';
import GameRecipePanel from './elements/recipe-panel.js';
import GameRecipeTabs from './elements/recipe-tabs.js';
import GameRelationPanel from './elements/relation-panel.js';
import {onPageMount} from './page-lifecycle.js';
import './detail-common.js';

if (!customElements.get('db-item-actions')) customElements.define('db-item-actions', GameActions);
if (!customElements.get('db-recipe-panel')) customElements.define('db-recipe-panel', GameRecipePanel);
if (!customElements.get('db-recipe-tabs')) customElements.define('db-recipe-tabs', GameRecipeTabs);
if (!customElements.get('db-relation-panel')) customElements.define('db-relation-panel', GameRelationPanel);

onPageMount(signal => {
  const audio = document.querySelector('#orchestrion-player');
  audio?.addEventListener('error', () => {
    const err = document.querySelector('#orchestrion-error');
    if (err) err.hidden = false;
  }, { signal });

  const kit = document.querySelector('.portrait-kit');
  if (kit?.querySelector('.portrait-open') && typeof HTMLDialogElement !== 'undefined') {
    import('./portrait-lightbox.js').then(({initPortraitLightbox}) => {
      if (!signal.aborted && kit.isConnected) initPortraitLightbox(kit, { signal });
    });
  }
});

document.addEventListener('click', event => {
  const btn = event.target?.closest?.('[data-tryon-id]');
  if (!btn) return;
  const itemId = Number(btn.dataset.tryonId);
  if (!Number.isSafeInteger(itemId) || itemId <= 0) return;
  event.preventDefault();
  const name = btn.dataset.tryonName || '';
  const preview = document.querySelector('db-preview');
  if (preview) {
    preview.scrollIntoView({behavior: 'smooth', block: 'start'});
    window.dispatchEvent(new CustomEvent('icexiv:try-on-item', {detail: {itemId, name}}));
  }
});
