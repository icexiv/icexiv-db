export default class GameRecipeTabs extends HTMLElement {
  #ac = null;

  connectedCallback() {
    if (this._init) return;
    this._init = true;
    this.#ac = new AbortController();
    const { signal } = this.#ac;

    const tabs = [...this.querySelectorAll('.recipe-craft-tab')];
    const panels = [...this.querySelectorAll('section.recipe-entry[data-craft]')];
    const activeLabel = this.querySelector('[data-active-craft]');
    if (!tabs.length || !panels.length) return;

    const activate = craft => {
      if (!craft) return;
      for (const tab of tabs) {
        const selected = !tab.disabled && tab.dataset.craft === craft;
        tab.setAttribute('aria-selected', String(selected));
        tab.tabIndex = selected ? 0 : -1;
      }
      for (const panel of panels) {
        panel.hidden = panel.dataset.craft !== craft;
      }
      if (activeLabel) activeLabel.textContent = craft;
    };

    const syncFromHash = () => {
      const hash = window.location.hash.replace(/^#/, '');
      if (!hash.startsWith('recipe-')) return;
      const target = panels.find(p => p.id === hash);
      if (target?.dataset.craft) activate(target.dataset.craft);
    };

    const enabledTabs = tabs.filter(t => !t.disabled);
    for (const tab of enabledTabs) {
      tab.addEventListener('click', () => activate(tab.dataset.craft), { signal });
      tab.addEventListener('keydown', ev => {
        if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return;
        ev.preventDefault();
        const cur = enabledTabs.indexOf(tab);
        const next = enabledTabs[(cur + (ev.key === 'ArrowRight' ? 1 : -1) + enabledTabs.length) % enabledTabs.length];
        activate(next.dataset.craft);
        next.focus();
      }, { signal });
    }

    window.addEventListener('hashchange', syncFromHash, { signal });
    syncFromHash();
  }

  disconnectedCallback() {
    this.#ac?.abort();
    this.#ac = null;
    this._init = false;
  }
}
