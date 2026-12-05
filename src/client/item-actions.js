import GameActions from './elements/item-actions.js';
import GameRecipePanel from './elements/recipe-panel.js';
import GameRelationPanel from './elements/relation-panel.js';
import GamePreview from './elements/preview.js';

customElements.define('db-item-actions', GameActions);
customElements.define('db-recipe-panel', GameRecipePanel);
customElements.define('db-relation-panel', GameRelationPanel);
customElements.define('db-preview', GamePreview);

const audio = document.querySelector('#orchestrion-player');
audio?.addEventListener('error', () => { document.querySelector('#orchestrion-error').hidden = false; });
const kit = document.querySelector('.portrait-kit');
if (kit?.querySelector('.portrait-open') && typeof HTMLDialogElement !== 'undefined') {
  import('./portrait-lightbox.js').then(({initPortraitLightbox}) => initPortraitLightbox(kit));
}
