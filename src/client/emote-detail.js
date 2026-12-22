import './detail-common.js';

const copiedTimers = new WeakMap();
document.addEventListener('click', event => {
  const btn = event.target instanceof Element ? event.target.closest('button.emote-cmd-chip') : null;
  if (!(btn instanceof HTMLButtonElement)) return;
  const cmd = btn.dataset.cmd;
  if (!cmd) return;
  const markCopied = () => {
    btn.dataset.copied = '1';
    clearTimeout(copiedTimers.get(btn));
    copiedTimers.set(btn, setTimeout(() => { delete btn.dataset.copied; }, 1600));
  };
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(cmd).then(markCopied).catch(() => {});
  }
});
