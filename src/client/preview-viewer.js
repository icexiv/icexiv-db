// Unified WebGPU 3D preview viewer shell backed by persistent <icexiv-viewport>,
// unified <icexiv-controls>, and B+Tree VFS.
import {createImageControls, effectSelect, updateFrame, visorTarget} from './preview-effects.js';
import {sharedVfsSource} from './vfs-source.js';
import {itemIndex} from './site.js';
import {iconUrl} from './assets.js';
import {createRenderSettingsPanel, discoverRenderSettings} from './render-settings.js';
import {
  ACCESSORY_SLOTS,
  PRIMARY_GRID_ROW1,
  PRIMARY_GRID_ROW2,
  SLOT_LABELS,
  SLOT_SHORT_LABELS,
  applyDyeToAllSlots,
  clearWardrobe,
  createWardrobeState,
  equipWardrobeItem,
  equipWardrobeSet,
  formatDyeRecipeText,
  getLockedSlots,
  isWearableKind,
  normalizeSpecToWearable,
  resolveRingTargetSlot,
  setSlotStain,
  slotKeyForItem,
  unequipWardrobeSlot,
} from './preview-wardrobe.js';
import {
  HAIR_PRESETS,
  PAINT_PRESETS,
  SHADE_GROUPS,
  availableGenders,
  buildPreviewScene,
  describeCapabilities,
  equipmentAvailable,
  loadEmoteProgram,
  preferWearerTransport,
  usesActor,
} from './preview-scene-builder.js';
import {
  STOWED_POSES,
  candidateDrawnPoses,
  listAvailableActorPoses,
  resolveActorPose,
  resolveWeaponAttachment,
} from './game-tables.js';
import {
  FILE_CATEGORIES,
  ISSUE_CATEGORIES,
  KEY_WEBGPU_FEATURES,
  MAX_REPORT_IMAGES,
  buildDiagnosticReport,
  buildIssueSubmission,
  collectBrowserEnvironment,
  createPreviewDebugTracker,
  describeModelSpec,
  detectSoftwareRendering,
  extractFatalWebGpuErrors,
  formatBytes,
  prepareReportImage,
  probeWebGpuAdapter,
  submitIssueReport,
} from './preview-debug.js';

import {formatPreviewLoading} from './preview-loading.js';
import {
  applyStainUpdate,
  buildStainUpdates,
  commitWardrobeDelta,
} from './preview-v07-hooks.js';
import {
  acquireSingletonViewport,
  markSingletonDeviceLost,
} from './viewport-singleton.js';

export const RENDERER_RELEASE = 'v0.7.0';

export const BACKGROUND_PRESETS = [
  {id: 'studio', label: '默认深灰', mode: 'studio', color: '#252c31', swatch: '#252c31'},
  {id: 'black', label: '纯黑 (光效)', mode: 'solid', color: '#09090b', swatch: '#09090b'},
  {id: 'slate', label: '深蓝灰', mode: 'solid', color: '#1e293b', swatch: '#1e293b'},
  {id: 'neutral', label: '中性灰', mode: 'solid', color: '#737373', swatch: '#737373'},
  {id: 'white', label: '纯白 (轮廓)', mode: 'solid', color: '#ffffff', swatch: '#ffffff'},
  {id: 'chroma', label: '绿幕', mode: 'solid', color: '#00b140', swatch: '#00b140'},
  {id: 'transparent', label: '透明棋盘格', mode: 'transparent', color: '#252c31', checker: true},
];

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

function wrapDeg180(rad) {
  if (!Number.isFinite(rad)) return 0;
  return Math.atan2(Math.sin(rad), Math.cos(rad)) * RAD_TO_DEG;
}

const SHELL_STYLES = `
:host {
  display: block;
  min-width: 0;
  color: var(--ink, #0a0a0a);
  font: inherit;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button, select { font: inherit; color: inherit; }
button:focus-visible, select:focus-visible {
  outline: 2px solid var(--ring, #737373);
  outline-offset: 2px;
}

.shell {
  display: flex;
  flex-direction: column;
  max-width: 72rem;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 12px;
  overflow: hidden;
  background: var(--paper, #ffffff);
  box-shadow: 0 1px 3px rgba(0, 0, 0, .04);
}
.shell:fullscreen {
  max-width: none;
  width: 100vw;
  height: 100vh;
  border: 0;
  border-radius: 0;
}

/* Header */
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-height: 46px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--line, #e5e5e5);
  background: var(--paper, #ffffff);
}
.head-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.head-right {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}

/* Segmented controls */
.seg {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border-radius: 8px;
  background: var(--rail, #f5f5f5);
  border: 1px solid var(--line, #e5e5e5);
}
.seg button {
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dim, #686868);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, color 120ms, box-shadow 120ms;
}
.seg button:hover:not(:disabled):not([aria-pressed="true"]) {
  color: var(--ink, #0a0a0a);
}
.seg button[aria-pressed="true"] {
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .08);
}
.seg button:disabled {
  opacity: .35;
  cursor: not-allowed;
}
.seg.full {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  width: 100%;
}

/* Header icon/action buttons */
.hbtn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 30px;
  padding: 0 9px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--dim, #686868);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, color 120ms, border-color 120ms;
}
.hbtn:hover {
  background: var(--selected, #f5f5f5);
  color: var(--ink, #0a0a0a);
}
.hbtn[aria-pressed="true"] {
  background: var(--selected, #f5f5f5);
  border-color: var(--line, #e5e5e5);
  color: var(--ink, #0a0a0a);
}
.hbtn.icon {
  width: 30px;
  padding: 0;
}
.hbtn svg {
  width: 15px;
  height: 15px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.75;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.hbtn.report-btn {
  border-color: #dc2626;
  background: #dc2626;
  color: #ffffff;
}
.hbtn.report-btn:hover {
  border-color: #b91c1c;
  background: #b91c1c;
  color: #ffffff;
}

/* Header photo capture split menu */
.shot-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
}
.shot-split {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  overflow: hidden;
}
.shot-split .hbtn {
  height: 28px;
  border: 0;
  border-radius: 0;
  color: var(--ink, #0a0a0a);
}
.shot-split .shot-main {
  padding: 0 8px;
}
.shot-split .shot-caret {
  width: 22px;
  padding: 0;
  border-left: 1px solid var(--line, #e5e5e5);
  font-size: 10px;
  color: var(--dim, #686868);
}
.shot-menu {
  position: absolute;
  top: calc(100% + 5px);
  right: 0;
  z-index: 20;
  min-width: 168px;
  padding: 4px;
  border-radius: 9px;
  border: 1px solid var(--line, #e5e5e5);
  background: var(--paper, #ffffff);
  box-shadow: 0 10px 26px rgba(0, 0, 0, .14);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.shot-menu button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  height: 30px;
  padding: 0 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ink, #0a0a0a);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.shot-menu button:hover:not(:disabled) {
  background: var(--selected, #f5f5f5);
}
.shot-menu small {
  color: var(--dim, #686868);
  font-size: 10.5px;
}

/* Software rendering (CPU fallback adapter) restrained hint bar */
.soft-render-hint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  min-width: 0;
  padding: 6px 12px;
  border-bottom: 1px solid #e7d7b9;
  border-bottom-color: color-mix(in srgb, light-dark(#9a6318, #e5b869) 24%, var(--line, #e5e5e5));
  background: #fbf7ef;
  background: color-mix(in srgb, light-dark(#b45309, #f59e0b) 7%, var(--rail, #fafafa));
  color: #7c4a12;
  color: light-dark(#7c4a12, #f1cf91);
  font-size: 12px;
  line-height: 1.45;
}
.soft-render-main {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 1 1 auto;
}
.soft-render-icon {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  stroke: currentColor;
  fill: none;
  stroke-width: 1.8;
  stroke-linecap: round;
  stroke-linejoin: round;
  opacity: .88;
}
.soft-render-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
.soft-render-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}
.soft-render-env {
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  border: 1px solid #dec9a2;
  border-color: color-mix(in srgb, light-dark(#9a6318, #e5b869) 30%, var(--line, #e5e5e5));
  background: var(--paper, #ffffff);
  background: color-mix(in srgb, light-dark(#b45309, #f59e0b) 5%, var(--paper, #ffffff));
  color: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, border-color 120ms;
}
.soft-render-env:hover {
  background: color-mix(in srgb, light-dark(#b45309, #f59e0b) 14%, var(--paper, #ffffff));
  border-color: color-mix(in srgb, light-dark(#9a6318, #e5b869) 48%, var(--line, #e5e5e5));
}
.soft-render-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  opacity: .72;
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
  transition: background-color 120ms, opacity 120ms;
}
.soft-render-close:hover {
  opacity: 1;
  background: color-mix(in srgb, light-dark(#9a6318, #e5b869) 14%, transparent);
}

/* Main workspace */
.body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 296px;
  min-height: 0;
  flex: 1 1 auto;
  background: #252c31;
}
.body[data-inspector="closed"] {
  grid-template-columns: minmax(0, 1fr);
}
.stage {
  position: relative;
  min-width: 0;
  min-height: clamp(19rem, 48vw, 31rem);
  background: #252c31;
  overflow: hidden;
}
.shell:fullscreen .stage {
  min-height: 0;
  height: 100%;
}
.stage icexiv-viewport {
  display: block;
  width: 100%;
  height: 100%;
  min-height: clamp(19rem, 48vw, 31rem);
  --viewport-height: clamp(19rem, 48vw, 31rem);
}
.shell:fullscreen .stage icexiv-viewport {
  min-height: 100%;
  --viewport-height: 100%;
}

/* Floating stage overlays */
.load-pill {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 3;
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-width: min(24rem, calc(100% - 24px));
  padding: 8px 12px;
  border-radius: 10px;
  background: rgba(18, 22, 26, .92);
  border: 1px solid rgba(255, 255, 255, .12);
  color: rgba(255, 255, 255, .94);
  font-size: 12px;
  pointer-events: none;
  box-shadow: 0 4px 14px rgba(0, 0, 0, .28);
  contain: layout style;
}
.load-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.load-text {
  font-weight: 500;
  white-space: nowrap;
}
.load-detail {
  color: rgba(255, 255, 255, .62);
  font: 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.load-bar {
  width: 100%;
  height: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, .14);
  overflow: hidden;
}
.load-bar-fill {
  height: 100%;
  width: 0%;
  background: #38bdf8;
  border-radius: 999px;
  transition: width 120ms ease-out;
}
.load-bar[data-indeterminate] .load-bar-fill {
  width: 38%;
  animation: slide 1.1s ease-in-out infinite;
  will-change: transform;
}
@keyframes slide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(300%); }
}
.spinner {
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  border: 2px solid rgba(255, 255, 255, .25);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: spin .75s linear infinite;
  will-change: transform;
}
@keyframes spin { to { transform: rotate(360deg); } }

.notice {
  position: absolute;
  top: 12px;
  right: 12px;
  z-index: 3;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  max-width: min(22rem, calc(100% - 24px));
  padding: 7px 10px;
  border-radius: 8px;
  background: rgba(24, 24, 27, .92);
  color: #fde68a;
  font-size: 12px;
  line-height: 1.4;
}
.notice button {
  flex: 0 0 auto;
  border: 0;
  background: transparent;
  color: rgba(255, 255, 255, .7);
  cursor: pointer;
  padding: 0 2px;
  font-size: 14px;
  line-height: 1;
}
.notice button:hover { color: #fff; }
.notice .notice-report {
  padding: 2px 7px;
  border-radius: 5px;
  border: 1px solid rgba(253, 230, 138, .4);
  background: rgba(253, 230, 138, .14);
  color: #fde68a;
  font-size: 11.5px;
  line-height: 1.3;
  white-space: nowrap;
}
.notice .notice-report:hover {
  background: rgba(253, 230, 138, .26);
  color: #fff;
}

.gpu-error-banner {
  position: absolute;
  top: 12px;
  left: 12px;
  right: 12px;
  z-index: 4;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 12px;
  max-width: min(40rem, calc(100% - 24px));
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid rgba(248, 113, 113, .45);
  background: rgba(69, 10, 10, .94);
  backdrop-filter: blur(8px);
  color: #fee2e2;
  font-size: 12px;
  line-height: 1.45;
  box-shadow: 0 8px 24px rgba(0, 0, 0, .36);
}
.gpu-error-main {
  flex: 1 1 15rem;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.gpu-error-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}
.gpu-error-badge {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 4px;
  background: rgba(239, 68, 68, .28);
  border: 1px solid rgba(252, 165, 165, .36);
  color: #fecaca;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
.gpu-error-headline {
  font-weight: 500;
  color: #fff5f5;
}
.gpu-error-detail {
  color: rgba(254, 202, 202, .85);
  font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.gpu-error-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px;
  flex: 0 0 auto;
}
.gpu-error-btn {
  height: 24px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid rgba(254, 202, 202, .35);
  background: rgba(254, 202, 202, .12);
  color: #fff5f5;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, border-color 120ms;
}
.gpu-error-btn:hover {
  background: rgba(254, 202, 202, .24);
  border-color: rgba(254, 202, 202, .55);
}
.gpu-error-close {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(254, 202, 202, .75);
  font-size: 15px;
  line-height: 1;
  cursor: pointer;
}
.gpu-error-close:hover {
  background: rgba(255, 255, 255, .1);
  color: #ffffff;
}

.cam-hud {
  position: absolute;
  left: 12px;
  bottom: 12px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: rgba(18, 22, 26, .68);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, .1);
}
.cam-hud button {
  height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, .75);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, color 120ms;
}
.cam-hud button:hover {
  background: rgba(255, 255, 255, .12);
  color: #ffffff;
}
.cam-hud button[aria-pressed="true"] {
  background: rgba(255, 255, 255, .22);
  color: #ffffff;
}
.cam-hud .cam-reset {
  width: 26px;
  padding: 0;
  font-size: 13px;
}
.cam-lbl-short {
  display: none;
}
.cam-divider,
.pose-divider {
  width: 1px;
  height: 14px;
  margin: 0 2px;
  background: rgba(255, 255, 255, .16);
  flex: 0 0 auto;
}

.pose-hud {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 3;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 9px;
  background: rgba(18, 22, 26, .68);
  backdrop-filter: blur(8px);
  border: 1px solid rgba(255, 255, 255, .1);
  max-width: calc(100% - 24px);
}
.pose-hud button {
  height: 26px;
  padding: 0 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: rgba(255, 255, 255, .75);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 120ms, color 120ms;
}
.pose-hud button:hover:not(:disabled) {
  background: rgba(255, 255, 255, .12);
  color: #ffffff;
}
.pose-hud button[aria-pressed="true"] {
  background: rgba(255, 255, 255, .22);
  color: #ffffff;
}
.pose-menu-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
}
.pose-menu-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 120px;
}
.pose-menu-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.pose-caret {
  font-size: 10px;
  opacity: .75;
  flex: 0 0 auto;
}
.pose-menu {
  position: absolute;
  right: 0;
  bottom: calc(100% + 6px);
  z-index: 6;
  min-width: 128px;
  max-height: 224px;
  overflow-y: auto;
  padding: 4px;
  border-radius: 9px;
  background: rgba(18, 22, 26, .92);
  backdrop-filter: blur(10px);
  border: 1px solid rgba(255, 255, 255, .12);
  box-shadow: 0 10px 26px rgba(0, 0, 0, .42);
  display: flex;
  flex-direction: column;
  gap: 1px;
  scrollbar-width: thin;
}
.pose-menu .pose-option {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  height: 28px;
  padding: 0 9px;
  text-align: left;
  color: rgba(255, 255, 255, .82);
}
.pose-menu .pose-option:hover {
  background: rgba(255, 255, 255, .12);
  color: #ffffff;
}
.pose-menu .pose-option[aria-selected="true"] {
  background: rgba(255, 255, 255, .2);
  color: #ffffff;
}
.pose-option-check {
  font-size: 11px;
  opacity: .9;
}

.hint {
  position: absolute;
  top: 10px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2;
  padding: 3px 8px;
  border-radius: 6px;
  background: rgba(18, 22, 26, .62);
  color: rgba(255, 255, 255, .78);
  font-size: 11px;
  white-space: nowrap;
  pointer-events: none;
  transition: opacity 300ms;
}
.hint-touch { display: none; }
.hint[data-faded] { opacity: 0; }

/* Right Inspector */
.inspector {
  display: flex;
  flex-direction: column;
  gap: 0;
  border-left: 1px solid var(--line, #e5e5e5);
  background: var(--rail, #fafafa);
  overflow-y: auto;
  max-height: clamp(19rem, 48vw, 31rem);
  scrollbar-width: thin;
}
.shell:fullscreen .inspector {
  max-height: none;
}
.insp-head {
  position: sticky;
  top: 0;
  z-index: 3;
  padding: 8px 12px;
  border-bottom: 1px solid var(--line, #e5e5e5);
  background: var(--paper, #ffffff);
}
.sec {
  padding: 12px;
  border-bottom: 1px solid var(--line, #e5e5e5);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.sec:last-child { border-bottom: 0; }
.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.sec-title {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
  color: var(--dim, #686868);
}
.sec-reset {
  height: 20px;
  padding: 0 6px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 5px;
  background: var(--paper, #ffffff);
  color: var(--dim, #686868);
  font-size: 11px;
  cursor: pointer;
  transition: color 120ms, border-color 120ms, background-color 120ms;
}
.sec-reset:hover:not(:disabled) {
  border-color: #c8c8c8;
  color: var(--ink, #0a0a0a);
}
.sec-reset:disabled {
  opacity: .38;
  cursor: default;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.field-label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  color: var(--dim, #686868);
}
.select {
  width: 100%;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  font-size: 12.5px;
  cursor: pointer;
}
.effect-row { gap: 8px; }
.effect-row .select { width: 64%; min-width: 0; height: 29px; }
.advanced > summary { padding: 10px 12px; cursor: pointer; }
.advanced { border-bottom: 1px solid var(--line, #e5e5e5); }
.select:hover { border-color: #c8c8c8; }
.field-help {
  margin: 0;
  color: var(--dim, #686868);
  font-size: 11px;
  line-height: 1.45;
}
.render-toggle { width: 100%; }
.render-number { height: 30px; }
button:disabled, select:disabled, input:disabled {
  opacity: .45;
  cursor: not-allowed;
}

/* Dye picker */
.dye-slots {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: 6px;
}
.dye-slot {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 8px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  font-size: 12px;
  cursor: pointer;
  min-width: 0;
  transition: border-color 120ms, box-shadow 120ms;
}
.dye-slot[aria-pressed="true"] {
  border-color: var(--accent, #171717);
  box-shadow: 0 0 0 1px var(--accent, #171717);
}
.dye-dot {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  flex: 0 0 auto;
  border: 1px solid rgba(0, 0, 0, .18);
  background: repeating-linear-gradient(-45deg, #fff, #fff 3px, #e5e5e5 3px, #e5e5e5 6px);
}
.dye-slot-label {
  flex: 1 1 auto;
  min-width: 0;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dye-clear {
  flex: 0 0 auto;
  border: 0;
  background: transparent;
  color: var(--dim, #686868);
  padding: 0 2px;
  font-size: 13px;
  line-height: 1;
  cursor: pointer;
}
.dye-clear:hover { color: var(--ink, #0a0a0a); }

.shade-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
}
.shade-tabs button {
  height: 22px;
  padding: 0 6px;
  border: 1px solid transparent;
  border-radius: 5px;
  background: transparent;
  color: var(--dim, #686868);
  font-size: 11px;
  cursor: pointer;
}
.shade-tabs button:hover {
  background: var(--selected, #f0f0f0);
  color: var(--ink, #0a0a0a);
}
.shade-tabs button[aria-pressed="true"] {
  background: var(--paper, #ffffff);
  border-color: var(--line, #e5e5e5);
  color: var(--ink, #0a0a0a);
  font-weight: 600;
}

.swatch-grid {
  display: grid;
  grid-template-columns: repeat(7, minmax(0, 1fr));
  gap: 5px;
}
.swatch {
  position: relative;
  aspect-ratio: 1;
  width: 100%;
  padding: 0;
  border: 1px solid rgba(0, 0, 0, .16);
  border-radius: 6px;
  cursor: pointer;
  transition: transform 100ms, box-shadow 100ms;
}
.swatch:hover {
  transform: scale(1.08);
  z-index: 1;
}
.swatch[aria-pressed="true"] {
  box-shadow: 0 0 0 2px var(--paper, #ffffff), 0 0 0 3.5px var(--accent, #171717);
  z-index: 2;
}
.swatch.original {
  background: repeating-linear-gradient(-45deg, #fff, #fff 4px, #e2e8f0 4px, #e2e8f0 8px);
}
.swatch.checker {
  background-color: #ffffff;
  background-image:
    linear-gradient(45deg, #cbd5e1 25%, transparent 25%),
    linear-gradient(-45deg, #cbd5e1 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #cbd5e1 75%),
    linear-gradient(-45deg, transparent 75%, #cbd5e1 75%);
  background-size: 10px 10px;
  background-position: 0 0, 0 5px, 5px -5px, -5px 0;
}

.bg-custom-row {
  display: flex;
  align-items: center;
  gap: 8px;
}
.bg-color-pill {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  cursor: pointer;
  font-size: 12px;
  color: var(--ink, #0a0a0a);
}
.bg-color-pill:hover { border-color: #c8c8c8; }
.bg-color-input {
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: none;
  cursor: pointer;
  flex: 0 0 auto;
}
.bg-color-input::-webkit-color-swatch-wrapper { padding: 0; }
.bg-color-input::-webkit-color-swatch { border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px; }
.bg-color-input::-moz-color-swatch { border: 1px solid rgba(0, 0, 0, .18); border-radius: 4px; }
.bg-color-hex {
  font: 11.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--dim, #686868);
}

/* Range sliders in Scene & Camera pane */
.param-row {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.param-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  font-size: 12px;
  color: var(--dim, #686868);
}
.param-val {
  border: 0;
  background: transparent;
  padding: 0 3px;
  border-radius: 4px;
  color: var(--ink, #0a0a0a);
  font: 11.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.param-val:hover {
  background: var(--selected, #eaeaea);
}
.param-range {
  appearance: none;
  width: 100%;
  height: 22px;
  margin: 0;
  background: transparent;
  cursor: pointer;
  --progress: 50%;
}
.param-range::-webkit-slider-runnable-track {
  height: 4px;
  border-radius: 4px;
  background: linear-gradient(to right, var(--accent, #171717) var(--progress), #dcdcdc var(--progress));
}
.param-range::-moz-range-track {
  height: 4px;
  border-radius: 4px;
  background: linear-gradient(to right, var(--accent, #171717) var(--progress), #dcdcdc var(--progress));
}
.param-range::-webkit-slider-thumb {
  appearance: none;
  width: 12px;
  height: 12px;
  margin-top: -4px;
  border-radius: 50%;
  border: 1.5px solid var(--paper, #ffffff);
  background: var(--accent, #171717);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .22);
}
.param-range::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 1.5px solid var(--paper, #ffffff);
  background: var(--accent, #171717);
  box-shadow: 0 1px 2px rgba(0, 0, 0, .22);
}
.quick-chips {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.quick-chip {
  height: 19px;
  padding: 0 5px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 4px;
  background: var(--paper, #ffffff);
  color: var(--dim, #686868);
  font: 10.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  cursor: pointer;
}
.quick-chip:hover {
  border-color: #c8c8c8;
  color: var(--ink, #0a0a0a);
}
.export-btns {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}
.export-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  height: 30px;
  padding: 0 8px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 120ms, background-color 120ms;
}
.export-btn:hover:not(:disabled) {
  border-color: #bdbdbd;
  background: var(--selected, #f5f5f5);
}
.export-btn:disabled {
  opacity: .45;
  cursor: not-allowed;
}

.preset-swatches {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}
.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.pill-toggle {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--dim, #686868);
  font-size: 12px;
  cursor: pointer;
}
.pill-toggle[aria-pressed="true"] {
  border-color: var(--accent, #171717);
  background: var(--accent, #171717);
  color: var(--paper, #ffffff);
}

/* Mobile compact slot strip (never overlaid on canvas) */
.mobile-slot-strip {
  display: none;
}

/* Wardrobe Tab UI */
.wd-head-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.wd-set-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--ink, #0a0a0a);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wd-actions {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(0, 1fr));
  gap: 5px;
}
.wd-btn {
  height: 27px;
  padding: 0 7px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 6px;
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: border-color 120ms, background-color 120ms, color 120ms;
}
.wd-btn:hover:not(:disabled) {
  border-color: #bcbcbc;
  background: var(--selected, #f5f5f5);
}
.wd-btn.primary {
  border-color: var(--accent, #171717);
  background: var(--accent, #171717);
  color: var(--paper, #ffffff);
}
.wd-btn.primary:hover:not(:disabled) {
  opacity: .9;
}
.wd-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 5px;
}
.wd-acc-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 5px;
}
.wd-slot {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-width: 0;
  min-height: 54px;
  padding: 4px 3px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  font-size: 10.5px;
  cursor: pointer;
  transition: border-color 120ms, box-shadow 120ms, background-color 120ms;
}
.wd-slot:hover {
  border-color: #bdbdbd;
}
.wd-slot[aria-pressed="true"] {
  border-color: var(--accent, #171717);
  box-shadow: 0 0 0 1px var(--accent, #171717);
}
.wd-slot[data-locked="true"] {
  background: repeating-linear-gradient(-45deg, var(--rail, #f5f5f5), var(--rail, #f5f5f5) 4px, #ebebeb 4px, #ebebeb 8px);
  color: var(--dim, #686868);
}
.wd-slot-lbl {
  font-size: 10px;
  color: var(--dim, #686868);
  line-height: 1.1;
  white-space: nowrap;
}
.wd-slot-icon {
  width: 24px;
  height: 24px;
  border-radius: 4px;
  object-fit: contain;
  display: block;
}
.wd-slot-empty {
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  color: #a3a3a3;
}
.wd-slot-star {
  position: absolute;
  top: 2px;
  right: 3px;
  font-size: 9px;
  line-height: 1;
  color: var(--accent, #171717);
}
.wd-slot-lock {
  position: absolute;
  top: 2px;
  left: 3px;
  font-size: 9px;
  line-height: 1;
  color: var(--dim, #686868);
}
.wd-slot-dots {
  position: absolute;
  right: 3px;
  bottom: 3px;
  display: inline-flex;
  gap: 2px;
}
.wd-slot-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  border: 1px solid rgba(0, 0, 0, .28);
}
.wd-active-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}
.wd-active-meta {
  display: flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}
.wd-active-slot-tag {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--selected, #efefef);
  color: var(--ink, #0a0a0a);
  font-size: 11px;
  font-weight: 600;
}
.wd-active-name {
  margin: 0;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink, #0a0a0a);
  overflow-wrap: anywhere;
}
.wd-active-btns {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
}
.wd-mini-btn,
.wd-mini-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 22px;
  padding: 0 7px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 5px;
  background: var(--paper, #ffffff);
  color: var(--dim, #686868);
  font-size: 11px;
  text-decoration: none;
  cursor: pointer;
  white-space: nowrap;
}
.wd-mini-btn:hover:not(:disabled),
.wd-mini-link:hover {
  border-color: #bcbcbc;
  color: var(--ink, #0a0a0a);
}
.wd-lock-note {
  margin: 0;
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--selected, #f2f2f2);
  color: var(--dim, #525252);
  font-size: 11px;
  line-height: 1.4;
}
.wd-cand-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 14rem;
  overflow-y: auto;
  scrollbar-width: thin;
}
.wd-cand {
  display: flex;
  align-items: center;
  gap: 7px;
  width: 100%;
  min-width: 0;
  padding: 5px 7px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: border-color 120ms, background-color 120ms;
}
.wd-cand:hover {
  border-color: #bcbcbc;
  background: var(--rail, #fafafa);
}
.wd-cand[aria-pressed="true"] {
  border-color: var(--accent, #171717);
  background: var(--selected, #f3f3f3);
  font-weight: 600;
}
.wd-cand img {
  width: 22px;
  height: 22px;
  border-radius: 4px;
  flex: 0 0 auto;
}
.wd-cand-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.wd-badge {
  flex: 0 0 auto;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  border: 1px solid var(--line, #e5e5e5);
  background: var(--rail, #f5f5f5);
  color: var(--dim, #686868);
  white-space: nowrap;
}
.wd-badge.dual {
  border-color: var(--accent, #171717);
  background: var(--accent, #171717);
  color: var(--paper, #ffffff);
}
.wd-dye-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  flex-wrap: wrap;
}
.wd-dye-tools {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

/* Footer controls */
.foot {
  background: var(--paper, #ffffff);
  line-height: 1.4;
}
.foot icexiv-controls::part(controls) {
  padding-bottom: 8px;
}

/* Debug drawer */
.debug-panel {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--line, #e5e5e5);
  background: var(--rail, #fafafa);
  font-size: 12px;
}
.dbg-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  padding: 6px 12px;
  background: var(--paper, #ffffff);
  border-bottom: 1px solid var(--line, #e5e5e5);
}
.dbg-tabs {
  max-width: 100%;
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}
.dbg-tabs::-webkit-scrollbar {
  display: none;
}
.dbg-count {
  display: inline-block;
  min-width: 18px;
  padding: 0 5px;
  margin-left: 3px;
  border-radius: 999px;
  background: var(--rail, #f0f0f0);
  color: var(--ink, #0a0a0a);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.dbg-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.dbg-view {
  padding: 12px;
  max-height: 23rem;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  scrollbar-width: thin;
}
.dbg-view > *,
.report-body > * {
  flex-shrink: 0;
}
.shell:fullscreen .dbg-view {
  max-height: 36vh;
}
.dbg-summary {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 14px;
  padding: 8px 10px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 8px;
  background: var(--paper, #ffffff);
  color: var(--dim, #686868);
  font-variant-numeric: tabular-nums;
}
.dbg-summary strong {
  color: var(--ink, #0a0a0a);
  font-weight: 600;
}
.dbg-summary code {
  font: 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--ink, #0a0a0a);
}
.dbg-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.dbg-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}
.dbg-filter {
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 6px;
  background: var(--paper, #ffffff);
  color: var(--dim, #686868);
  font-size: 11.5px;
  cursor: pointer;
  font-variant-numeric: tabular-nums;
  transition: background-color 120ms, color 120ms, border-color 120ms;
}
.dbg-filter:hover {
  border-color: #c8c8c8;
  color: var(--ink, #0a0a0a);
}
.dbg-filter[aria-pressed="true"] {
  border-color: var(--accent, #171717);
  background: var(--accent, #171717);
  color: var(--paper, #ffffff);
}
.dbg-search {
  height: 26px;
  min-width: 170px;
  flex: 0 1 230px;
  padding: 0 8px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 6px;
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  font: inherit;
  font-size: 12px;
}
.dbg-search:focus {
  outline: 2px solid var(--ring, #737373);
  outline-offset: 1px;
}
.dbg-files-list {
  flex: 0 0 auto;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 8px;
  background: var(--paper, #ffffff);
  overflow: hidden;
}
.dbg-empty {
  padding: 16px;
  text-align: center;
  color: var(--dim, #686868);
}
.dbg-file-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) auto auto auto;
  align-items: center;
  gap: 8px;
  padding: 5px 10px;
  border-bottom: 1px solid var(--line, #e5e5e5);
  font-variant-numeric: tabular-nums;
}
.dbg-file-row:last-child { border-bottom: 0; }
.dbg-file-row:hover { background: var(--rail, #fafafa); }
.dbg-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 19px;
  padding: 0 5px;
  border-radius: 4px;
  font: 600 10px/1 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  letter-spacing: .02em;
  background: #f1f5f9;
  color: #475569;
}
.dbg-badge[data-cat="model"] { background: #e0f2fe; color: #0369a1; }
.dbg-badge[data-cat="material"] { background: #fef3c7; color: #92400e; }
.dbg-badge[data-cat="texture"] { background: #dcfce7; color: #166534; }
.dbg-badge[data-cat="anim"] { background: #f3e8ff; color: #6b21a8; }
.dbg-badge[data-cat="vfx"] { background: #ffe4e6; color: #9f1239; }
.dbg-badge[data-status="absent"] {
  background: transparent;
  color: #9ca3af;
  border: 1px dashed #d4d4d8;
}
.dbg-path {
  font: 11.5px/1.4 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--ink, #0a0a0a);
  overflow-wrap: anywhere;
  background: none;
  border: 0;
  padding: 0;
  text-align: left;
  cursor: pointer;
}
.dbg-path:hover { text-decoration: underline; text-underline-offset: 2px; }
.dbg-file-row[data-status="absent"] .dbg-path { color: var(--dim, #686868); }
.dbg-scope {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 4px;
  background: var(--rail, #f5f5f5);
  color: var(--dim, #686868);
  white-space: nowrap;
}
.dbg-size {
  font: 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--dim, #686868);
  white-space: nowrap;
  text-align: right;
}
.dbg-sha {
  font: 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  color: var(--dim, #686868);
  white-space: nowrap;
  background: none;
  border: 0;
  padding: 0;
  cursor: pointer;
}
.dbg-sha:hover { color: var(--ink, #0a0a0a); text-decoration: underline; }
.dbg-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.dbg-card {
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 8px;
  background: var(--paper, #ffffff);
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}
.dbg-card.full { grid-column: 1 / -1; }
.dbg-card-title {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .04em;
  text-transform: uppercase;
  color: var(--dim, #686868);
}
.dbg-kv {
  display: grid;
  grid-template-columns: 116px minmax(0, 1fr);
  gap: 5px 10px;
  align-items: baseline;
  font-size: 12px;
}
.dbg-k { color: var(--dim, #686868); white-space: nowrap; }
.dbg-v { color: var(--ink, #0a0a0a); overflow-wrap: anywhere; }
.dbg-v.mono { font: 11.5px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
.dbg-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}
.dbg-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 7px;
  border-radius: 5px;
  border: 1px solid var(--line, #e5e5e5);
  font-size: 11px;
  background: var(--rail, #fafafa);
  color: var(--dim, #686868);
}
.dbg-chip[data-ok="true"] { background: #ecfdf5; border-color: #a7f3d0; color: #065f46; }
.dbg-chip[data-warn="true"] { background: #fffbeb; border-color: #fde68a; color: #92400e; }
.dbg-chip[data-err="true"] { background: #fef2f2; border-color: #fecaca; color: #991b1b; }
.dbg-sublist {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.dbg-subitem {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 10px;
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--rail, #fafafa);
  font-size: 11.5px;
}
.dbg-subitem code {
  font: 11px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.dbg-details {
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 8px;
  background: var(--paper, #ffffff);
  padding: 8px 12px;
}
.dbg-details summary {
  cursor: pointer;
  font-weight: 500;
  color: var(--dim, #686868);
  user-select: none;
}
.dbg-details pre {
  margin: 8px 0 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--rail, #f5f5f5);
  font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  overflow-x: auto;
  max-height: 16rem;
}
.dbg-log-list {
  flex: 0 0 auto;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 8px;
  background: var(--paper, #ffffff);
  overflow: hidden;
}
.dbg-log-row {
  display: grid;
  grid-template-columns: 68px 66px minmax(0, 1fr);
  align-items: baseline;
  gap: 8px;
  padding: 4px 10px;
  border-bottom: 1px solid var(--line, #e5e5e5);
  font: 11.5px/1.45 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.dbg-log-row:last-child { border-bottom: 0; }
.dbg-log-row[data-level="warn"] { background: #fffbeb; color: #92400e; }
.dbg-log-row[data-level="error"] { background: #fef2f2; color: #991b1b; }
.dbg-log-t { color: var(--dim, #686868); text-align: right; font-variant-numeric: tabular-nums; }
.dbg-log-src {
  display: inline-block;
  text-align: center;
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 10px;
  background: var(--rail, #f5f5f5);
  color: var(--dim, #686868);
}
.dbg-log-msg { overflow-wrap: anywhere; }
.report-backdrop {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(10, 12, 15, .52);
  backdrop-filter: blur(3px);
}
.report-dialog {
  width: min(33rem, 100%);
  max-height: min(88dvh, 44rem);
  display: flex;
  flex-direction: column;
  border-radius: 12px;
  border: 1px solid var(--line, #e5e5e5);
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  box-shadow: 0 18px 48px rgba(0, 0, 0, .28);
  overflow: hidden;
  transition: border-color 120ms;
}
.report-dialog[data-drop="true"] {
  border-color: var(--accent, #171717);
}
.report-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  border-bottom: 1px solid var(--line, #e5e5e5);
  background: var(--paper, #ffffff);
}
.report-head-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.report-close {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--dim, #686868);
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
}
.report-close:hover {
  background: var(--rail, #f5f5f5);
  color: var(--ink, #0a0a0a);
}
.report-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 14px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 11px;
  font-size: 12.5px;
  scrollbar-width: thin;
}
.report-foot-btns {
  display: flex;
  align-items: center;
  gap: 6px;
  flex: 0 0 auto;
}
.report-media-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
}
.report-media-bar .hbtn,
.report-foot-btns .hbtn {
  border-color: var(--line, #e5e5e5);
  background: var(--rail, #fafafa);
  color: var(--ink, #0a0a0a);
}
.report-media-bar .hbtn:hover,
.report-foot-btns .hbtn:hover {
  border-color: #c8c8c8;
  background: var(--selected, #f5f5f5);
}
.report-thumbs {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.report-thumb {
  position: relative;
  width: 96px;
  height: 68px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  overflow: hidden;
  background: #18181b;
}
.report-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.report-thumb-size {
  position: absolute;
  left: 4px;
  bottom: 4px;
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(0, 0, 0, .68);
  color: #fff;
  font: 10px/1.2 ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}
.report-thumb-del {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, .72);
  color: #fff;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.report-thumb-del:hover { background: #dc2626; }
.report-cats {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.report-cat {
  height: 28px;
  padding: 0 10px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--dim, #686868);
  font-size: 12px;
  cursor: pointer;
  transition: background-color 120ms, color 120ms, border-color 120ms;
}
.report-cat:hover { border-color: #c8c8c8; color: var(--ink, #0a0a0a); }
.report-cat[aria-pressed="true"] {
  border-color: var(--accent, #171717);
  background: var(--accent, #171717);
  color: var(--paper, #ffffff);
}
.report-textarea {
  width: 100%;
  min-height: 4.5rem;
  resize: vertical;
  padding: 8px 10px;
  border: 1px solid var(--line, #e5e5e5);
  border-radius: 7px;
  background: var(--paper, #ffffff);
  color: var(--ink, #0a0a0a);
  font: inherit;
  font-size: 12.5px;
  line-height: 1.5;
}
.report-textarea:focus {
  outline: 2px solid var(--ring, #737373);
  outline-offset: 1px;
}
.report-foot {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-top: 1px solid var(--line, #e5e5e5);
  background: var(--paper, #ffffff);
}
.report-note {
  font-size: 11.5px;
  color: var(--dim, #686868);
}
.report-submit {
  height: 30px;
  padding: 0 14px;
  border: 1px solid var(--accent, #171717);
  border-radius: 7px;
  background: var(--accent, #171717);
  color: var(--paper, #ffffff);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}
.report-submit:disabled {
  opacity: .55;
  cursor: not-allowed;
}
.report-result {
  padding: 8px 10px;
  border-radius: 7px;
  font-size: 12px;
  line-height: 1.45;
}
.report-result[data-kind="ok"] {
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #065f46;
}
.report-result[data-kind="err"] {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b;
}
.report-result a {
  color: inherit;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.report-result-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}
.report-result-btn {
  height: 24px;
  padding: 0 8px;
  border: 1px solid currentColor;
  border-radius: 5px;
  background: rgba(255, 255, 255, .65);
  color: inherit;
  font: inherit;
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
}
.report-result-btn:hover {
  background: #ffffff;
}

@media (max-width: 720px) {
  .head {
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px 8px;
  }
  .head-left {
    flex: 1 1 100%;
    min-width: 0;
  }
  .title { display: none; }
  .mode-seg {
    display: flex;
    width: 100%;
    max-width: 100%;
  }
  .mode-seg button {
    flex: 1 1 0;
    min-width: 0;
    padding: 0 8px;
  }
  .head-right {
    flex: 1 1 100%;
    justify-content: flex-end;
    gap: 2px;
  }
  .head .hbtn:not(.icon) {
    width: 30px;
    padding: 0;
  }
  .head .hbtn:not(.icon) span {
    display: none;
  }
  .shot-split .shot-main {
    width: 30px;
    padding: 0;
  }
  .shot-split .shot-caret {
    width: 20px;
  }
  .soft-render-hint {
    align-items: flex-start;
    padding: 6px 8px;
    gap: 6px 8px;
    font-size: 11.5px;
  }
  .soft-render-icon {
    margin-top: 2px;
  }
  .mobile-slot-strip {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 52px;
    max-width: 100%;
    padding: 4px 8px;
    overflow-x: auto;
    overflow-y: hidden;
    background: var(--paper, #ffffff);
    border-top: 1px solid var(--line, #e5e5e5);
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
  }
  .mobile-slot-strip::-webkit-scrollbar {
    display: none;
  }
  .mobile-slot-btn {
    position: relative;
    flex: 0 0 auto;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 40px;
    min-width: 48px;
    padding: 0 8px;
    border: 1px solid var(--line, #e5e5e5);
    border-radius: 7px;
    background: var(--rail, #f5f5f5);
    color: var(--ink, #0a0a0a);
    font-size: 11.5px;
    font-weight: 500;
    white-space: nowrap;
    cursor: pointer;
  }
  .mobile-slot-btn[aria-pressed="true"] {
    border-color: var(--accent, #171717);
    background: var(--accent, #171717);
    color: var(--paper, #ffffff);
  }
  .mobile-slot-btn[data-locked="true"] {
    opacity: .6;
    background: repeating-linear-gradient(-45deg, var(--rail, #f5f5f5), var(--rail, #f5f5f5) 4px, #ebebeb 4px, #ebebeb 8px);
  }
  .mobile-slot-btn img {
    width: 22px;
    height: 22px;
    border-radius: 4px;
  }
  .mobile-slot-dots {
    display: inline-flex;
    gap: 2px;
  }
  .close-btn {
    font-size: 0;
  }
  .head .hbtn.close-btn span {
    display: inline;
    font-size: 16px;
  }
  .body {
    grid-template-columns: minmax(0, 1fr);
  }
  .inspector {
    border-left: 0;
    border-top: 1px solid var(--line, #e5e5e5);
    max-height: 24rem;
  }
  .inspector .sec {
    padding: 8px 10px;
    gap: 7px;
  }
  .inspector .wd-grid,
  .inspector .wd-acc-row {
    display: none;
  }
  .inspector .wd-cand-list {
    max-height: 9rem;
  }
  .cam-hud,
  .pose-hud {
    background: rgba(18, 22, 26, .84);
    backdrop-filter: none;
  }
  .foot icexiv-controls::part(controls) {
    padding: 6px 8px 10px;
  }
  .hint { display: none; }
  .dbg-grid { grid-template-columns: minmax(0, 1fr); }
  .dbg-file-row { grid-template-columns: 48px minmax(0, 1fr) auto; }
  .dbg-scope, .dbg-sha { display: none; }
  .report-backdrop { padding: 12px; }
}
@media (hover: none) and (pointer: coarse) {
  .hint { display: block; }
  .hint-mouse { display: none; }
  .hint-touch { display: inline; }
}
@media (max-width: 520px) {
  .dbg-bar {
    padding: 6px 8px;
    gap: 6px;
  }
  .dbg-tabs button {
    padding: 0 8px;
    font-size: 12px;
  }
  .dbg-view {
    padding: 10px 8px;
    max-height: min(60dvh, 24rem);
  }
  .dbg-kv {
    grid-template-columns: 92px minmax(0, 1fr);
  }
  .dbg-search {
    min-width: 0;
    flex: 1 1 100%;
  }
  .cam-hud {
    left: 8px;
    bottom: 8px;
    padding: 2px;
    gap: 1px;
    border-radius: 8px;
  }
  .cam-hud [data-preset="upper"] {
    display: none;
  }
  .cam-lbl-full {
    display: none;
  }
  .cam-lbl-short {
    display: inline;
  }
  .cam-hud button {
    height: 24px;
    padding: 0 6px;
    font-size: 11px;
  }
  .cam-hud .cam-reset {
    width: 24px;
    font-size: 12px;
  }
  .pose-hud {
    right: 8px;
    bottom: 8px;
    padding: 2px;
    gap: 1px;
    border-radius: 8px;
    max-width: calc(100% - 156px);
  }
  .pose-hud button {
    height: 24px;
    padding: 0 6px;
    font-size: 11px;
  }
  .pose-menu-btn {
    max-width: 78px;
    gap: 2px;
  }
  .cam-divider,
  .pose-divider {
    margin: 0 1px;
  }
}
`;

function esc(raw) {
  return String(raw ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

async function copyText(text, btn, doneLabel = '已复制 ✓') {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    if (btn) {
      const orig = btn.dataset.origLabel ?? btn.textContent;
      btn.dataset.origLabel = orig;
      btn.textContent = doneLabel;
      clearTimeout(btn._copyTimer);
      btn._copyTimer = setTimeout(() => { btn.textContent = orig; }, 1400);
    }
  } catch {}
}

let stainsPromise;
function loadStains() {
  if (!stainsPromise) {
    const stainsUrl = new URL('stains.json', itemIndex());
    stainsPromise = fetch(stainsUrl).then(r => (r.ok ? r.json() : {})).catch(() => ({}));
  }
  return stainsPromise;
}

function stainDisplayName(id, info) {
  if (!id || !info) return '原色';
  const raw = String(info.name ?? '').trim();
  if (raw && !/^\d+$/.test(raw)) return raw;
  return `染料 #${id}`;
}

class IcexivPreviewShell extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: 'open'}).innerHTML = `
      <style>${SHELL_STYLES}</style>
      <section class="shell" aria-label="3D 预览视窗">
        <header class="head">
          <div class="head-left">
            <div class="seg mode-seg" role="group" aria-label="预览模式" hidden></div>
            <h3 class="title"></h3>
          </div>
          <div class="head-right">
            <div class="shot-wrap">
              <div class="shot-split">
                <button type="button" class="hbtn shot-main" aria-label="拍照" title="保存当前画面 PNG (S)" disabled>
                  <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3.5 6.5h2.4l1.3-2h5.6l1.3 2h2.4a1.5 1.5 0 0 1 1.5 1.5v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 15.5V8a1.5 1.5 0 0 1 1.5-1.5Z"/><circle cx="10" cy="11.5" r="2.8"/></svg>
                  <span>拍照</span>
                </button>
                <button type="button" class="hbtn shot-caret" aria-label="更多拍照选项" aria-haspopup="menu" aria-expanded="false" title="更多拍照与导出选项" disabled>▾</button>
              </div>
              <div class="shot-menu" role="menu" aria-label="拍照选项" hidden>
                <button type="button" role="menuitem" data-shot="current"><span>当前背景 PNG</span><small>S</small></button>
                <button type="button" role="menuitem" data-shot="transparent"><span>透明底 PNG</span><small>拼图推荐</small></button>
                <button type="button" role="menuitem" data-shot="clipboard"><span>复制图片到剪贴板</span></button>
              </div>
            </div>
            <button type="button" class="hbtn inspector-toggle" aria-label="参数" aria-pressed="true" hidden>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M4 10h12M4 14h12"/><circle cx="7" cy="6" r="1.5" fill="currentColor"/><circle cx="13" cy="10" r="1.5" fill="currentColor"/><circle cx="9" cy="14" r="1.5" fill="currentColor"/></svg>
              <span>参数</span>
            </button>
            <button type="button" class="hbtn debug-toggle" aria-pressed="false" title="调试与环境信息">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M7 8a3 3 0 0 1 6 0v4.5a3 3 0 0 1-6 0V8Z"/><path d="M8.5 5.2 7.2 3.6M11.5 5.2l1.3-1.6M4 10h3M13 10h3M4.6 7l2.5.9M15.4 7l-2.5.9M4.6 13.4l2.5-.9M15.4 13.4l-2.5-.9"/></svg>
              <span>调试</span>
            </button>
            <button type="button" class="hbtn report-btn" title="上报渲染问题">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 3.5v13"/><path d="M5 4.2h9.5l-2.1 3.3 2.1 3.3H5"/></svg>
              <span>上报</span>
            </button>
            <button type="button" class="hbtn icon fs-btn" aria-label="全屏" title="全屏">
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 8V4h4M16 8V4h-4M4 12v4h4M16 12v4h-4"/></svg>
            </button>
            <button type="button" class="hbtn close-btn" aria-label="关闭预览">关闭 <span aria-hidden="true">×</span></button>
          </div>
        </header>
        <div class="soft-render-hint" role="status" aria-live="polite" hidden>
          <div class="soft-render-main">
            <svg class="soft-render-icon" viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="7.5"/><path d="M10 6.8v4.1M10 13.6h.01"/></svg>
            <span class="soft-render-text"></span>
          </div>
          <div class="soft-render-actions">
            <button type="button" class="soft-render-env">查看环境</button>
            <button type="button" class="soft-render-close" aria-label="关闭软渲染提示">×</button>
          </div>
        </div>
        <div class="body" data-inspector="closed">
          <div class="stage">
            <div class="load-pill" role="status" aria-live="polite" hidden>
              <div class="load-row"><span class="spinner" aria-hidden="true"></span><span class="load-text"></span></div>
              <span class="load-detail" hidden></span>
              <div class="load-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" data-indeterminate><div class="load-bar-fill"></div></div>
            </div>
            <div class="notice" role="status" hidden><span class="notice-text"></span><button type="button" class="notice-report" title="提交渲染问题报告">上报</button><button type="button" class="notice-close" aria-label="关闭提示">×</button></div>
            <div class="gpu-error-banner" role="alert" hidden>
              <div class="gpu-error-main">
                <div class="gpu-error-head">
                  <span class="gpu-error-badge">WebGPU 渲染异常</span>
                  <span class="gpu-error-headline"></span>
                </div>
                <span class="gpu-error-detail" hidden></span>
              </div>
              <div class="gpu-error-actions">
                <button type="button" class="gpu-error-btn gpu-error-copy">复制诊断信息</button>
                <button type="button" class="gpu-error-btn gpu-error-debug">查看渲染日志</button>
                <button type="button" class="gpu-error-close" aria-label="关闭异常提示">×</button>
              </div>
            </div>
            <div class="cam-hud" role="group" aria-label="镜头控制">
              <button type="button" data-preset="full" aria-pressed="true" hidden>全身</button>
              <button type="button" data-preset="upper" aria-pressed="false" hidden>半身</button>
              <button type="button" data-preset="head" aria-pressed="false" hidden><span class="cam-lbl-full">头部</span><span class="cam-lbl-short" aria-hidden="true">头</span></button>
              <button type="button" data-preset="back" aria-pressed="false" hidden><span class="cam-lbl-full">背面</span><span class="cam-lbl-short" aria-hidden="true">背</span></button>
              <span class="cam-divider" hidden></span>
              <button type="button" class="cam-reset" aria-label="复位视角" title="复位视角 (R / Home)">↺</button>
            </div>
            <div class="pose-hud" role="group" aria-label="姿态与武器状态" hidden></div>
            <span class="hint"><span class="hint-mouse">左键旋转 · 右键平移 · 滚轮缩放 · 双击复位</span><span class="hint-touch">单指旋转 · 双指平移/缩放</span></span>
          </div>
          <div class="mobile-slot-strip" role="group" aria-label="装备槽位" hidden></div>
          <aside class="inspector" aria-label="预览参数" hidden></aside>
        </div>
        <div class="foot"></div>
        <section class="debug-panel" aria-label="调试面板" hidden>
          <div class="dbg-bar">
            <div class="seg dbg-tabs" role="tablist" aria-label="调试视图">
              <button type="button" role="tab" data-dbg-tab="files" aria-selected="true" aria-pressed="true">游戏文件 <span class="dbg-count">0</span></button>
              <button type="button" role="tab" data-dbg-tab="model" aria-selected="false" aria-pressed="false">模型与场景</button>
              <button type="button" role="tab" data-dbg-tab="env" aria-selected="false" aria-pressed="false">浏览器环境</button>
              <button type="button" role="tab" data-dbg-tab="logs" aria-selected="false" aria-pressed="false">渲染日志</button>
            </div>
            <div class="dbg-actions">
              <button type="button" class="hbtn dbg-refresh" title="刷新实时状态">刷新</button>
              <button type="button" class="hbtn dbg-copy" title="复制完整 JSON 诊断报告">复制 JSON</button>
            </div>
          </div>
          <div class="dbg-view" data-dbg-pane="files">
            <div class="dbg-summary"></div>
            <div class="dbg-toolbar">
              <div class="dbg-filters" role="group" aria-label="文件分类筛选"></div>
              <input type="search" class="dbg-search" placeholder="筛选路径 / 扩展名 / SHA…" aria-label="搜索游戏文件">
            </div>
            <div class="dbg-files-list"></div>
          </div>
          <div class="dbg-view" data-dbg-pane="model" hidden></div>
          <div class="dbg-view" data-dbg-pane="env" hidden></div>
          <div class="dbg-view" data-dbg-pane="logs" hidden></div>
        </section>
        <div class="report-backdrop" hidden>
          <div class="report-dialog" role="dialog" aria-modal="true" aria-label="上报渲染问题">
            <div class="report-head">
              <h4 class="report-head-title">上报渲染问题</h4>
              <button type="button" class="report-close" aria-label="关闭上报窗口">×</button>
            </div>
            <div class="report-body"></div>
            <div class="report-foot"></div>
          </div>
        </div>
      </section>
    `;
  }
}

if (!customElements.get('icexiv-preview-shell')) {
  customElements.define('icexiv-preview-shell', IcexivPreviewShell);
}

export function mountPreview(host, spec, assets, root, {canReport = true} = {}) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'preview-launch';
  button.textContent = ({emote: '查看动作', outfit: '整套试穿', customize: '预览外观', npc: '查看 3D 外观'})[spec.kind] ?? '查看 3D 模型';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  host.append(button, status);
  host.hidden = false;

  const sdkRev = RENDERER_RELEASE;
  const viewportUrl = new URL(`model-sdk/icexiv-viewport.js?v=${sdkRev}`, root);
  const controlsUrl = new URL(`model-sdk/icexiv-controls.js?v=${sdkRev}`, root);
  let session;
  let shell;
  let activeApi = null;
  let openingPromise = null;
  let viewportHandle = null;
  let activeTransport = null;
  let closing = false;

  function close() {
    if (closing) return;
    closing = true;
    try {
      if (document.fullscreenElement && shell?.shadowRoot?.contains(document.fullscreenElement)) {
        document.exitFullscreen?.().catch(() => {});
      }
      session?.abort();
      session = undefined;
      if (activeTransport) {
        try { activeTransport.target = null; } catch {}
        activeTransport = null;
      }
      const handle = viewportHandle;
      viewportHandle = null;
      handle?.release?.();
      activeApi = null;
      openingPromise = null;
      shell?.remove();
      shell = undefined;
      button.disabled = false;
      button.hidden = false;
      status.textContent = '';
    } finally {
      closing = false;
    }
  }

  async function open(openOpts = {}) {
    session = new AbortController();
    const {signal} = session;

    button.hidden = true;
    status.textContent = '';

    shell = document.createElement('icexiv-preview-shell');
    const sr = shell.shadowRoot;
    const shellEl = sr.querySelector('.shell');
    const titleEl = sr.querySelector('.title');
    const modeSeg = sr.querySelector('.mode-seg');
    const shotWrapEl = sr.querySelector('.shot-wrap');
    const shotMainBtn = sr.querySelector('.shot-main');
    const shotCaretBtn = sr.querySelector('.shot-caret');
    const shotMenuEl = sr.querySelector('.shot-menu');
    const inspectorToggle = sr.querySelector('.inspector-toggle');
    const debugToggle = sr.querySelector('.debug-toggle');
    const reportBtn = sr.querySelector('.report-btn');
    const fsBtn = sr.querySelector('.fs-btn');
    const closeBtn = sr.querySelector('.close-btn');
    const bodyEl = sr.querySelector('.body');
    const stageEl = sr.querySelector('.stage');
    const mobileSlotStripEl = sr.querySelector('.mobile-slot-strip');
    const loadPill = sr.querySelector('.load-pill');
    const loadText = sr.querySelector('.load-text');
    const loadDetail = sr.querySelector('.load-detail');
    const loadBar = sr.querySelector('.load-bar');
    const loadBarFill = sr.querySelector('.load-bar-fill');
    const noticeEl = sr.querySelector('.notice');
    const noticeText = sr.querySelector('.notice-text');
    const noticeReportBtn = sr.querySelector('.notice-report');
    const noticeClose = sr.querySelector('.notice-close') ?? noticeEl.querySelector('button');
    const gpuErrorBanner = sr.querySelector('.gpu-error-banner');
    const gpuErrorHeadline = sr.querySelector('.gpu-error-headline');
    const gpuErrorDetail = sr.querySelector('.gpu-error-detail');
    const gpuErrorCopyBtn = sr.querySelector('.gpu-error-copy');
    const gpuErrorDebugBtn = sr.querySelector('.gpu-error-debug');
    const gpuErrorCloseBtn = sr.querySelector('.gpu-error-close');
    const softRenderHint = sr.querySelector('.soft-render-hint');
    const softRenderText = sr.querySelector('.soft-render-text');
    const softRenderEnvBtn = sr.querySelector('.soft-render-env');
    const softRenderCloseBtn = sr.querySelector('.soft-render-close');
    const presetBtns = [...sr.querySelectorAll('.cam-hud [data-preset]')];
    const camDivider = sr.querySelector('.cam-divider');
    const camReset = sr.querySelector('.cam-reset');
    const poseHudEl = sr.querySelector('.pose-hud');
    const hintEl = sr.querySelector('.hint');
    const inspectorEl = sr.querySelector('.inspector');
    const footEl = sr.querySelector('.foot');
    const debugPanelEl = sr.querySelector('.debug-panel');
    const dbgTabBtns = [...sr.querySelectorAll('[data-dbg-tab]')];
    const dbgCountEl = sr.querySelector('.dbg-count');
    const dbgRefreshBtn = sr.querySelector('.dbg-refresh');
    const dbgCopyBtn = sr.querySelector('.dbg-copy');
    const dbgFilesPane = sr.querySelector('[data-dbg-pane="files"]');
    const dbgSummaryEl = sr.querySelector('.dbg-summary');
    const dbgFiltersEl = sr.querySelector('.dbg-filters');
    const dbgSearchInput = sr.querySelector('.dbg-search');
    const dbgFilesListEl = sr.querySelector('.dbg-files-list');
    const dbgModelPane = sr.querySelector('[data-dbg-pane="model"]');
    const dbgEnvPane = sr.querySelector('[data-dbg-pane="env"]');
    const dbgLogsPane = sr.querySelector('[data-dbg-pane="logs"]');
    const reportBackdropEl = sr.querySelector('.report-backdrop');
    const reportDialogEl = sr.querySelector('.report-dialog');
    const reportCloseBtn = sr.querySelector('.report-close');
    const reportBodyEl = sr.querySelector('.report-body');
    const reportFootEl = sr.querySelector('.report-foot');

    titleEl.textContent = spec.name || document.querySelector('#item-detail h1, #emote-detail h1, #npc-detail h1')?.textContent || '3D 预览';
    status.before(shell);
    closeBtn.onclick = () => { close(); button.focus({preventScroll: true}); };
    closeBtn.focus({preventScroll: true});
    noticeClose.onclick = () => { noticeEl.hidden = true; };
    fsBtn.onclick = () => {
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      else shellEl.requestFullscreen?.().catch(() => {});
    };

    const baseSource = sharedVfsSource(assets);
    const tracker = createPreviewDebugTracker(baseSource);
    const source = tracker.source;

    const urlParams = new URLSearchParams(globalThis.location?.search ?? '');
    let debugOpen = urlParams.get('debug') === '1' || globalThis.location?.hash === '#debug';
    let activeDebugTab = 'files';
    let activeFileFilter = 'all';
    let fileSearchQuery = '';
    let dismissedGpuErrorSig = '';
    let lastGpuErrorSig = '';
    let softRenderDismissed = false;
    let webgpuEnvInfo = null;
    let lastRendererDiag = null;
    let currentQualityTier = 'auto';
    let userChangedQuality = false;
    let autoLowApplied = false;
    let applySoftFallbackQuality = null;
    const gpuHealthTimers = new Set();

    const debugCtx = {
      vp: null,
      state: null,
      actors: {},
      mountMeta: null,
      actionMeta: null,
      stains: {},
      pendingScene: null,
      scene: null,
      sceneControls: null,
      fileSnapshot: null,
      lastSnapshotKey: '',
      error: null,
      incremental: {
        stainHits: 0,
        stainFallbacks: 0,
        slotHits: 0,
        slotFallbacks: 0,
      },
      timings: {
        sdkImportMs: null,
        metaLoadMs: null,
        sceneBuildMs: null,
        sceneLoadMs: null,
        commitTotalMs: null,
      },
    };

    function renderDebugFileRows() {
      const snap = debugCtx.fileSnapshot;
      if (!snap) {
        dbgFilesListEl.innerHTML = `<div class="dbg-empty">${debugCtx.error ? '场景未能完成加载，尚未产生游戏文件记录。' : '正在解析与加载游戏资源…'}</div>`;
        return;
      }
      const sourceList = activeFileFilter === 'absent'
        ? snap.absent
        : activeFileFilter === 'all'
          ? snap.loaded
          : snap.loaded.filter(f => f.category === activeFileFilter);
      const q = fileSearchQuery.trim().toLowerCase();
      const filtered = q
        ? sourceList.filter(f => f.path.includes(q)
          || f.ext.includes(q)
          || (f.sha256 && f.sha256.includes(q))
          || f.scopes.some(s => s.toLowerCase().includes(q)))
        : sourceList;

      if (!filtered.length) {
        dbgFilesListEl.innerHTML = `<div class="dbg-empty">没有匹配的游戏文件记录。</div>`;
        return;
      }

      dbgFilesListEl.innerHTML = filtered.map(f => {
        const isAbsent = f.status === 'absent';
        const scopeText = f.scopes.join(', ') || 'scene';
        const sizeText = isAbsent
          ? 'NotFound'
          : `${formatBytes(f.bytes)}${f.cacheHit ? ' · 缓存' : ''}`;
        const shaCell = f.sha256
          ? `<button type="button" class="dbg-sha" data-copy="${esc(f.sha256)}" title="点击复制完整 SHA-256：${esc(f.sha256)}">${esc(f.sha256.slice(0, 12))}</button>`
          : `<span class="dbg-sha">—</span>`;
        return `<div class="dbg-file-row" data-status="${esc(f.status)}">`
          + `<span class="dbg-badge" data-cat="${esc(f.category)}" data-status="${esc(f.status)}" title="${esc(f.categoryLabel)}">${esc(f.badge)}</span>`
          + `<button type="button" class="dbg-path" data-copy="${esc(f.path)}" title="点击复制游戏路径：${esc(f.path)}">${esc(f.path)}</button>`
          + `<span class="dbg-scope" title="加载作用域">${esc(scopeText)}</span>`
          + `<span class="dbg-size">${esc(sizeText)}</span>`
          + shaCell
          + `</div>`;
      }).join('');
    }

    function renderDebugFilesPane() {
      const snap = debugCtx.fileSnapshot;
      const vfsStats = source.stats() ?? {};
      const gameVer = vfsStats.manifestMeta?.gameVersion;
      const rootSha = vfsStats.vfsRoot;

      if (snap) {
        const parts = [
          `<span>已加载 <strong>${snap.loaded.length}</strong> 个文件</span>`,
          `<span>总大小 <strong>${esc(formatBytes(snap.totalBytes))}</strong></span>`,
          `<span>网络 / 缓存 <strong>${snap.networkCount} / ${snap.cacheHitCount}</strong></span>`,
        ];
        if (snap.absent.length) {
          parts.push(`<span>可选探测未命中 <strong>${snap.absent.length}</strong></span>`);
        }
        if (gameVer) parts.push(`<span>客户端 <code>${esc(gameVer)}</code></span>`);
        if (rootSha) parts.push(`<span title="VFS B+Tree Root: ${esc(rootSha)}">VFS <code>${esc(rootSha.slice(0, 12))}…</code></span>`);
        dbgSummaryEl.innerHTML = parts.join('');
      } else {
        dbgSummaryEl.innerHTML = `<span>正在等待场景资源统计…</span>`
          + (gameVer ? `<span>客户端 <code>${esc(gameVer)}</code></span>` : '')
          + (rootSha ? `<span>VFS <code>${esc(rootSha.slice(0, 12))}…</code></span>` : '');
      }

      if (activeFileFilter === 'absent' && !snap?.absent?.length) activeFileFilter = 'all';

      dbgFiltersEl.replaceChildren();
      const cats = snap
        ? FILE_CATEGORIES.filter(c => c.id === 'all' || (snap.byCategory[c.id] ?? 0) > 0)
        : [FILE_CATEGORIES[0]];
      for (const c of cats) {
        const count = snap ? (snap.byCategory[c.id] ?? 0) : 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'dbg-filter';
        btn.textContent = `${c.label} (${count})`;
        btn.setAttribute('aria-pressed', String(activeFileFilter === c.id));
        btn.onclick = () => {
          activeFileFilter = c.id;
          renderDebugFilesPane();
        };
        dbgFiltersEl.append(btn);
      }
      if (snap?.absent?.length) {
        const absentBtn = document.createElement('button');
        absentBtn.type = 'button';
        absentBtn.className = 'dbg-filter';
        absentBtn.textContent = `探测缺失 (${snap.absent.length})`;
        absentBtn.title = '引擎按规则试探但 VFS 中不存在的可选候选路径（如可选变体、回退或特效）';
        absentBtn.setAttribute('aria-pressed', String(activeFileFilter === 'absent'));
        absentBtn.onclick = () => {
          activeFileFilter = 'absent';
          renderDebugFilesPane();
        };
        dbgFiltersEl.append(absentBtn);
      }

      renderDebugFileRows();
    }

    function renderKvHtml(rows) {
      return `<div class="dbg-kv">${rows.map(r => (
        `<span class="dbg-k">${esc(r.label)}</span>`
        + `<span class="dbg-v${r.mono ? ' mono' : ''}">${esc(r.value)}</span>`
      )).join('')}</div>`;
    }

    function renderDebugModelPane() {
      const specRows = describeModelSpec(spec, debugCtx.state, {
        stains: debugCtx.stains,
        actors: debugCtx.actors,
        mountMeta: debugCtx.mountMeta,
      });

      const cam = debugCtx.vp?.getCamera?.() ?? null;
      const t = debugCtx.timings;
      const runtimeRows = [
        {
          label: '预览模式',
          value: debugCtx.state ? (debugCtx.state.mode === 'actor' ? '角色装配 (actor)' : '单件展示 (standalone)') : '未初始化',
          mono: true,
        },
      ];
      if (cam) {
        runtimeRows.push({
          label: '镜头参数',
          value: `yaw=${cam.yaw.toFixed(2)} · pitch=${cam.pitch.toFixed(2)} · roll=${Number(cam.roll ?? 0).toFixed(2)} · zoom=${cam.zoom.toFixed(2)} · pan=[${cam.pan.map(v => v.toFixed(2)).join(', ')}]`,
          mono: true,
        });
      }
      const sceneEnv = debugCtx.vp?.getSceneEnvironment?.() ?? null;
      if (sceneEnv) {
        const bgDesc = sceneEnv.background.mode === 'transparent'
          ? '透明棋盘格'
          : sceneEnv.background.mode === 'solid'
            ? `纯色 ${sceneEnv.background.color}`
            : `默认深灰 (${sceneEnv.background.color})`;
        runtimeRows.push({
          label: '场景与光照',
          value: `背景 ${bgDesc} · 光向 ${Math.round((sceneEnv.lighting.yaw || 0) * RAD_TO_DEG)}° · 主光 ${Math.round((sceneEnv.lighting.key ?? 1) * 100)}% · 环境 ${Math.round((sceneEnv.lighting.ambient ?? 1) * 100)}%`,
          mono: true,
        });
      }
      if (debugCtx.vp) {
        const dur = Number(debugCtx.vp.duration || 0);
        const cur = Number(debugCtx.vp.currentTime || 0);
        runtimeRows.push({
          label: '播放状态',
          value: `${debugCtx.vp.paused ? '已暂停' : '播放中'}${dur > 0 ? ` · ${cur.toFixed(2)}s / ${dur.toFixed(2)}s` : ''}${debugCtx.sceneControls?.resident ? ` · 常驻特效 ${debugCtx.vp.residentEnabled ? '开启' : '关闭'}` : ''}`,
        });
      }
      const timingParts = [];
      if (t.sdkImportMs != null) timingParts.push(`SDK ${t.sdkImportMs.toFixed(1)}ms`);
      if (t.metaLoadMs != null) timingParts.push(`元数据 ${t.metaLoadMs.toFixed(1)}ms`);
      if (t.sceneBuildMs != null) timingParts.push(`组图 ${t.sceneBuildMs.toFixed(1)}ms`);
      if (t.sceneLoadMs != null) timingParts.push(`引擎装配 ${t.sceneLoadMs.toFixed(1)}ms`);
      if (timingParts.length) {
        runtimeRows.push({label: '阶段耗时', value: timingParts.join(' · '), mono: true});
      }
      if (debugCtx.error) {
        runtimeRows.push({label: '错误信息', value: debugCtx.error});
      }
      if (debugCtx.sceneControls?.warnings?.length) {
        runtimeRows.push({label: '引擎警告', value: debugCtx.sceneControls.warnings.join('；')});
      }

      const scene = debugCtx.scene;
      const sc = debugCtx.sceneControls;
      let graphHtml = `<div class="dbg-empty">尚未构建场景图。</div>`;
      if (scene?.entities?.length) {
        const entityItems = scene.entities.map(ent => {
          const a = ent.asset ?? ent.variants?.[0]?.asset ?? {};
          let entryDesc = '';
          if (a.kind === 'actor') entryDesc = a.sklb || '';
          else if (a.kind === 'equipment' && a.piece) {
            entryDesc = `slot=${a.piece.equipSlotCategory} modelMain=${a.piece.modelMain} stains=[${(a.piece.stainIds ?? [0, 0]).join(',')}]`;
          } else if (a.model) entryDesc = a.model;

          const anim = sc?.animations?.[ent.id];
          const res = sc?.residents?.find(r => r.entity === ent.id);
          const tags = [];
          if (anim) {
            const clip = anim.clips?.find(c => c.name === anim.record) ?? anim.clips?.[0];
            tags.push(`动画: ${anim.record}${clip ? ` (${clip.duration.toFixed(2)}s)` : ''} · 共 ${anim.clips?.length ?? 0} 段`);
          }
          if (res) tags.push(`常驻粒子: ${res.count} 组 (${res.enabled ? '开启' : '关闭'})`);

          return `<div class="dbg-subitem">`
            + `<strong><code>${esc(ent.id)}</code></strong>`
            + `<span class="dbg-scope">${esc(a.kind || 'variants')}</span>`
            + (entryDesc ? `<code>${esc(entryDesc)}</code>` : '')
            + (tags.length ? `<span style="color:var(--dim,#686868)">${esc(tags.join(' · '))}</span>` : '')
            + `</div>`;
        }).join('');

        const attachItems = (scene.attachments ?? []).map(edge => {
          const rel = edge.kind === 'wear'
            ? 'wear · 蒙皮槽穿戴'
            : edge.kind === 'origin'
              ? 'origin · 原点跟随'
              : `bone · ${edge.anchor ?? '?'}`;
          return `<div class="dbg-subitem"><code>${esc(edge.parent)}</code> <span>──[${esc(rel)}]──▶</span> <code>${esc(edge.child)}</code></div>`;
        }).join('');

        const actionItems = (scene.actions ?? []).map(act => (
          `<div class="dbg-subitem"><strong>动作 <code>${esc(act.id)}</code></strong>`
          + (act.target ? `<span class="dbg-scope">target: ${esc(act.target)}</span>` : '')
          + (act.program?.entry ? `<code>${esc(act.program.entry)}</code>` : '')
          + `<span style="color:var(--dim,#686868)">剪辑 ${act.program?.clips?.length ?? 0} · 特效命令 ${act.program?.effects?.length ?? 0} · 道具 ${act.program?.props?.length ?? 0}</span>`
          + `</div>`
        )).join('');

        graphHtml = `<div class="dbg-sublist">${entityItems}${attachItems}${actionItems}</div>`;
      }

      const rawJson = JSON.stringify({
        spec,
        state: debugCtx.state,
        scene: debugCtx.scene,
        sceneControls: debugCtx.sceneControls,
      }, null, 2);

      dbgModelPane.innerHTML = `<div class="dbg-grid">`
        + `<div class="dbg-card"><h4 class="dbg-card-title">物品与模型参数</h4>${renderKvHtml(specRows)}</div>`
        + `<div class="dbg-card"><h4 class="dbg-card-title">装配状态与耗时</h4>${renderKvHtml(runtimeRows)}</div>`
        + `<div class="dbg-card full"><h4 class="dbg-card-title">场景实体与挂载图 (${scene?.entities?.length ?? 0} 实体 · ${scene?.attachments?.length ?? 0} 挂载)</h4>${graphHtml}</div>`
        + `</div>`
        + `<details class="dbg-details"><summary>查看原始 Spec / PreviewScene / SceneControls JSON</summary><pre><code>${esc(rawJson)}</code></pre></details>`;
    }

    async function renderDebugEnvPane() {
      const env = await collectBrowserEnvironment({
        sdkRev,
        vp: debugCtx.vp,
        vfsStats: source.stats(),
      });
      if (signal.aborted) return;

      const hostRows = [
        {label: '浏览器与系统', value: env.summary},
        {label: '操作系统平台', value: `${env.platform} · 语言 ${env.language}`},
        {
          label: 'CPU / 内存',
          value: `${env.hardwareConcurrency ? `${env.hardwareConcurrency} 逻辑线程` : '线程数未知'} · ${env.deviceMemoryGb ? `约 ${env.deviceMemoryGb} GB 内存` : '设备内存未公开'}`,
        },
        {
          label: '画布与屏幕',
          value: env.canvas.cssWidth > 0
            ? `CSS ${env.canvas.cssWidth}×${env.canvas.cssHeight} · 渲染像素 ${env.canvas.pixelWidth}×${env.canvas.pixelHeight} (采样倍率 ${env.canvas.effectiveRatio}x, DPR ${env.canvas.dpr})`
            : `DPR ${env.canvas.dpr}${env.screen ? ` · 屏幕 ${env.screen.width}×${env.screen.height}` : ''}`,
          mono: true,
        },
        {label: 'User-Agent', value: env.userAgent || '未知', mono: true},
      ];

      const capChips = [
        ['WebGPU API', env.capabilities.webgpu],
        ['OffscreenCanvas', env.capabilities.offscreenCanvas],
        ['Web Worker', env.capabilities.worker],
        ['WebAssembly', env.capabilities.wasm],
        ['跨源隔离 (COI)', env.crossOriginIsolated],
      ].map(([lbl, ok]) => (
        `<span class="dbg-chip" data-ok="${ok}">${ok ? '✓' : '—'} ${esc(lbl)}</span>`
      )).join('');

      const gpu = env.webgpu;
      const gpuRows = [];
      if (!gpu.available) {
        gpuRows.push({label: 'WebGPU 状态', value: '不可用（navigator.gpu 未暴露，请检查浏览器版本或硬件加速开关）'});
      } else if (!gpu.adapterFound) {
        gpuRows.push({label: 'WebGPU 状态', value: gpu.error || '未能获取 WebGPU 适配器'});
      } else {
        const swGpu = detectSoftwareRendering({webgpu: gpu}, lastRendererDiag);
        gpuRows.push({
          label: 'WebGPU 状态',
          value: `${swGpu.isSoftware ? '软件回退适配器 (Fallback)' : '硬件加速适配器'} · 画布格式 ${gpu.preferredCanvasFormat ?? '未知'}`,
          mono: true,
        });
        if (gpu.info) {
          const adapterParts = [
            gpu.info.vendor && `vendor=${gpu.info.vendor}`,
            gpu.info.architecture && `arch=${gpu.info.architecture}`,
            gpu.info.device && `device=${gpu.info.device}`,
            gpu.info.description && gpu.info.description,
          ].filter(Boolean);
          gpuRows.push({label: 'GPU 适配器', value: adapterParts.join(' · ') || '浏览器已隐藏具体型号', mono: true});
        }
        if (gpu.limits) {
          gpuRows.push({
            label: '硬件上限',
            value: `2D贴图 ${gpu.limits.maxTextureDimension2D}px · 单缓冲 ${formatBytes(gpu.limits.maxBufferSize)} · 存储绑定 ${formatBytes(gpu.limits.maxStorageBufferBindingSize)}`,
            mono: true,
          });
        }
      }
      if (env.webglHint?.renderer) {
        gpuRows.push({label: '底层图形驱动', value: env.webglHint.renderer, mono: true});
      }

      const featureSet = new Set(gpu.features ?? []);
      const gpuFeatureChips = KEY_WEBGPU_FEATURES.map(f => {
        const ok = featureSet.has(f.id);
        return `<span class="dbg-chip" data-ok="${ok}" title="${esc(f.id)}">${ok ? '✓' : '—'} ${esc(f.label)}</span>`;
      }).join('');

      const vfs = env.vfs ?? {};
      const vfsRows = [
        {label: 'Renderer SDK', value: `icexiv-renderer @ ${sdkRev}`, mono: true},
        {
          label: '资产清单版本',
          value: vfs.manifestMeta?.gameVersion
            ? `${vfs.manifestMeta.gameVersion}${vfs.manifestMeta.updatedAt ? ` (更新于 ${vfs.manifestMeta.updatedAt})` : ''}`
            : '尚未加载或内联根模式',
          mono: true,
        },
        {label: 'VFS B+Tree Root', value: vfs.vfsRoot || '未解析', mono: true},
        {label: '索引 / 对象源', value: `index: ${vfs.indexBase || '—'} · blobs: ${vfs.blobsBase || '—'}`, mono: true},
        {
          label: 'VFS 内存缓存',
          value: `B+Tree 节点 ${vfs.cachedNodes ?? 0} 个 · 游戏文件块 ${vfs.cachedBlobs ?? 0} 个 (${formatBytes(vfs.cachedBlobBytes ?? 0)})`,
          mono: true,
        },
      ];

      const allFeaturesDetails = gpu.features?.length
        ? `<details class="dbg-details"><summary>全部已启用 WebGPU 特性 (${gpu.features.length} 项)</summary><pre><code>${esc(gpu.features.join('\n'))}</code></pre></details>`
        : '';

      dbgEnvPane.innerHTML = `<div class="dbg-grid">`
        + `<div class="dbg-card"><h4 class="dbg-card-title">浏览器与宿主环境</h4>${renderKvHtml(hostRows)}<div class="dbg-chips">${capChips}</div></div>`
        + `<div class="dbg-card"><h4 class="dbg-card-title">WebGPU 与图形硬件</h4>${renderKvHtml(gpuRows)}${gpu.adapterFound ? `<div class="dbg-chips">${gpuFeatureChips}</div>` : ''}</div>`
        + `<div class="dbg-card full"><h4 class="dbg-card-title">渲染器 SDK 与内容寻址 VFS</h4>${renderKvHtml(vfsRows)}</div>`
        + `</div>`
        + allFeaturesDetails;
    }

    async function collectFullReport() {
      const [env, renderer] = await Promise.all([
        collectBrowserEnvironment({
          sdkRev,
          vp: debugCtx.vp,
          vfsStats: source.stats(),
        }),
        debugCtx.vp?.getDiagnostics?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      return buildDiagnosticReport({
        env,
        spec,
        state: debugCtx.state,
        scene: debugCtx.scene,
        sceneControls: debugCtx.sceneControls,
        camera: debugCtx.vp?.getCamera?.() ?? null,
        sceneEnvironment: debugCtx.vp?.getSceneEnvironment?.() ?? null,
        timings: debugCtx.timings,
        fileSnapshot: debugCtx.fileSnapshot,
        renderer,
        error: debugCtx.error,
      });
    }

    async function renderDebugLogsPane() {
      const renderer = await (debugCtx.vp?.getDiagnostics?.().catch(() => null) ?? Promise.resolve(null));
      if (signal.aborted) return;
      if (renderer) {
        lastRendererDiag = renderer;
        syncGpuErrorBanner(extractFatalWebGpuErrors(renderer));
        syncSoftRenderState(renderer);
      }

      const gpu = renderer?.gpu;
      const adapterRows = [];
      if (gpu?.adapter) {
        const a = gpu.adapter;
        adapterRows.push({
          label: 'wgpu 适配器',
          value: [a.name, a.deviceType, a.backend].filter(Boolean).join(' · ') || '未知',
          mono: true,
        });
        if (a.driver || a.driverInfo) {
          adapterRows.push({
            label: '驱动版本',
            value: [a.driver, a.driverInfo].filter(Boolean).join(' · '),
            mono: true,
          });
        }
        adapterRows.push({
          label: 'Surface / 纹理压缩',
          value: `${gpu.surfaceFormat ?? '—'} (${(gpu.canvasSize ?? [0, 0]).join('×')}) · BC 压缩 ${gpu.bcCompression ? '已启用' : '未启用'}`,
          mono: true,
        });
        if (gpu.effectiveTier || gpu.msaaSamples) {
          adapterRows.push({
            label: '当前渲染档位',
            value: [
              gpu.effectiveTier && `tier=${gpu.effectiveTier}`,
              gpu.effectiveSamples != null ? `samples=${gpu.effectiveSamples}x` : (gpu.msaaSamples ? `msaa=${gpu.msaaSamples}x` : ''),
            ].filter(Boolean).join(' · '),
            mono: true,
          });
        }
      }
      if (renderer?.deviceLoss) {
        adapterRows.push({label: '设备丢失', value: renderer.deviceLoss});
      }
      if (gpu?.uncapturedErrors?.length) {
        adapterRows.push({label: 'WebGPU 错误', value: gpu.uncapturedErrors.join('；')});
      }
      if (gpu?.panics?.length) {
        adapterRows.push({label: 'WASM Panic', value: gpu.panics.join('；')});
      }
      const wasmDiag = [...(gpu?.diagnostics ?? []), ...(gpu?.offhandDiagnostics ?? [])];
      if (wasmDiag.length) {
        adapterRows.push({label: '引擎内部诊断', value: wasmDiag.join('；')});
      }

      const logs = renderer?.logs ?? [];
      const logsHtml = logs.length
        ? `<div class="dbg-log-list">${logs.map(entry => (
          `<div class="dbg-log-row" data-level="${esc(entry.level)}">`
          + `<span class="dbg-log-t">+${Number(entry.t || 0).toFixed(1)}ms</span>`
          + `<span class="dbg-log-src">${esc(entry.source)}</span>`
          + `<span class="dbg-log-msg">${esc(entry.message)}</span>`
          + `</div>`
        )).join('')}</div>`
        : `<div class="dbg-empty">${debugCtx.vp ? '暂无渲染器日志记录。' : '渲染视口尚未启动（例如浏览器不支持 WebGPU）。'}</div>`;

      dbgLogsPane.innerHTML = (adapterRows.length
        ? `<div class="dbg-card"><h4 class="dbg-card-title">WASM / wgpu 渲染实例状态</h4>${renderKvHtml(adapterRows)}</div>`
        : '')
        + `<div class="dbg-summary"><span>时间线日志 <strong>${logs.length}</strong> 条</span>`
        + (renderer ? `<span>Worker <strong>${renderer.workerActive ? '运行中' : '已停止'}</strong></span>` : '')
        + `</div>`
        + logsHtml;
    }

    let reportCategory = null;
    let reportDescription = '';
    let reportImages = [];
    let reportSubmitting = false;
    let reportOutcome = null;
    let reportDom = null;

    function defaultReportCategory() {
      if (debugCtx.error) return 'other';
      if (spec.kind === 'emote') return 'animation';
      return 'model';
    }

    function clearReportImages() {
      for (const img of reportImages) {
        if (img.previewUrl) URL.revokeObjectURL?.(img.previewUrl);
      }
      reportImages = [];
      renderReportThumbs();
    }
    signal.addEventListener?.('abort', clearReportImages, {once: true});

    function renderReportThumbs() {
      if (!reportDom) return;
      const {thumbsEl, captureBtn, addImgBtn} = reportDom;
      thumbsEl.replaceChildren();
      thumbsEl.hidden = reportImages.length === 0;
      const full = reportImages.length >= MAX_REPORT_IMAGES;
      captureBtn.disabled = full || !debugCtx.vp?.captureScreenshot;
      addImgBtn.disabled = full;
      reportImages.forEach((img, idx) => {
        const item = document.createElement('div');
        item.className = 'report-thumb';
        const pic = document.createElement('img');
        pic.src = img.previewUrl || `data:${img.mime};base64,${img.dataBase64}`;
        pic.alt = `附图 ${idx + 1}`;
        const badge = document.createElement('span');
        badge.className = 'report-thumb-size';
        badge.textContent = formatBytes(img.bytes);
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'report-thumb-del';
        del.setAttribute('aria-label', `移除附图 ${idx + 1}`);
        del.textContent = '×';
        del.onclick = () => {
          const [removed] = reportImages.splice(idx, 1);
          if (removed?.previewUrl) URL.revokeObjectURL?.(removed.previewUrl);
          renderReportThumbs();
        };
        item.append(pic, badge, del);
        thumbsEl.append(item);
      });
    }

    async function appendImageBlobs(blobs) {
      for (const blob of blobs) {
        if (reportImages.length >= MAX_REPORT_IMAGES) {
          reportOutcome = {kind: 'err', text: `最多可附带 ${MAX_REPORT_IMAGES} 张图片`};
          syncReportOutcome();
          break;
        }
        try {
          const prepared = await prepareReportImage(blob);
          reportImages.push(prepared);
          reportOutcome = null;
        } catch (err) {
          reportOutcome = {kind: 'err', text: err?.message ?? String(err)};
        }
      }
      renderReportThumbs();
      syncReportOutcome();
    }

    let reportOpen = false;
    function closeReportModal() {
      if (!reportOpen) return;
      reportOpen = false;
      if (reportBackdropEl) reportBackdropEl.hidden = true;
      reportBtn?.focus?.({preventScroll: true});
    }

    function ensureReportDom() {
      if (reportDom) return reportDom;

      const summaryEl = document.createElement('div');
      summaryEl.className = 'dbg-summary';

      const catsWrap = document.createElement('div');
      catsWrap.className = 'report-cats';
      catsWrap.setAttribute('role', 'radiogroup');
      catsWrap.setAttribute('aria-label', '问题分类');

      const catBtns = ISSUE_CATEGORIES.map(c => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'report-cat';
        b.dataset.catId = c.id;
        b.textContent = c.label;
        if (c.hint) b.title = c.hint;
        b.onclick = () => {
          reportCategory = c.id;
          for (const x of catBtns) x.setAttribute('aria-pressed', String(x.dataset.catId === reportCategory));
          syncReportPreview();
        };
        catsWrap.append(b);
        return b;
      });

      const textarea = document.createElement('textarea');
      textarea.className = 'report-textarea';
      textarea.maxLength = 2000;
      textarea.placeholder = '简要描述遇到的问题（支持直接 Ctrl+V 粘贴截图，例如：拉拉菲尔试穿时袖口贴图异常、某特效缺失等）…';
      textarea.oninput = () => {
        reportDescription = textarea.value;
      };
      textarea.onpaste = e => {
        const items = [...(e.clipboardData?.items ?? [])];
        const imgBlobs = items.filter(it => it.type.startsWith('image/')).map(it => it.getAsFile()).filter(Boolean);
        if (imgBlobs.length) {
          e.preventDefault();
          appendImageBlobs(imgBlobs);
        }
      };

      if (reportDialogEl) {
        reportDialogEl.ondragover = e => {
          if ([...(e.dataTransfer?.types ?? [])].includes('Files')) {
            e.preventDefault();
            reportDialogEl.dataset.drop = 'true';
          }
        };
        reportDialogEl.ondragleave = () => { delete reportDialogEl.dataset.drop; };
        reportDialogEl.ondrop = e => {
          delete reportDialogEl.dataset.drop;
          const files = [...(e.dataTransfer?.files ?? [])].filter(f => f.type.startsWith('image/'));
          if (files.length) {
            e.preventDefault();
            appendImageBlobs(files);
          }
        };
      }

      const mediaBar = document.createElement('div');
      mediaBar.className = 'report-media-bar';

      const captureBtn = document.createElement('button');
      captureBtn.type = 'button';
      captureBtn.className = 'hbtn';
      captureBtn.textContent = '截取当前画面';
      captureBtn.title = '直接抓取当前 3D 视口画面作为附图';
      captureBtn.onclick = async () => {
        if (!debugCtx.vp?.captureScreenshot) return;
        captureBtn.disabled = true;
        try {
          const blob = await debugCtx.vp.captureScreenshot();
          await appendImageBlobs([blob]);
        } catch (err) {
          reportOutcome = {kind: 'err', text: `视口截图失败：${err?.message ?? err}`};
          syncReportOutcome();
          renderReportThumbs();
        }
      };

      const fileInput = document.createElement('input');
      fileInput.type = 'file';
      fileInput.accept = 'image/png,image/jpeg,image/webp';
      fileInput.multiple = true;
      fileInput.hidden = true;
      fileInput.onchange = () => {
        const files = [...(fileInput.files ?? [])];
        fileInput.value = '';
        if (files.length) appendImageBlobs(files);
      };

      const addImgBtn = document.createElement('button');
      addImgBtn.type = 'button';
      addImgBtn.className = 'hbtn';
      addImgBtn.textContent = '插入图片';
      addImgBtn.onclick = () => fileInput.click();

      const mediaHint = document.createElement('span');
      mediaHint.className = 'report-note';
      mediaHint.textContent = `支持粘贴 / 拖拽图片（最多 ${MAX_REPORT_IMAGES} 张）`;

      mediaBar.append(captureBtn, addImgBtn, fileInput, mediaHint);

      const thumbsEl = document.createElement('div');
      thumbsEl.className = 'report-thumbs';
      thumbsEl.hidden = true;

      const previewDetails = document.createElement('details');
      previewDetails.className = 'dbg-details';
      const previewSummary = document.createElement('summary');
      previewSummary.textContent = '查看自动随附的环境与渲染诊断 JSON';
      const previewPre = document.createElement('pre');
      const previewCode = document.createElement('code');
      previewPre.append(previewCode);
      previewDetails.append(previewSummary, previewPre);

      const resultEl = document.createElement('div');
      resultEl.className = 'report-result';
      resultEl.hidden = true;

      const note = document.createElement('span');
      note.className = 'report-note';
      note.textContent = '将自动随附硬件环境与渲染日志，同步至 GitHub Issue。';

      const footBtns = document.createElement('div');
      footBtns.className = 'report-foot-btns';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'hbtn';
      cancelBtn.textContent = '取消';
      cancelBtn.onclick = () => closeReportModal();

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'report-submit';
      submitBtn.textContent = '上报';
      submitBtn.onclick = async () => {
        if (reportSubmitting) return;
        const effectiveCat = reportCategory ?? defaultReportCategory();
        const desc = reportDescription.trim();
        if (!desc && !debugCtx.error && !reportImages.length) {
          reportOutcome = {kind: 'err', text: '请简要描述遇到的问题或附上一张截图后再上报。'};
          syncReportOutcome();
          textarea.focus();
          return;
        }
        reportSubmitting = true;
        reportOutcome = null;
        submitBtn.disabled = true;
        submitBtn.textContent = '正在上报…';
        syncReportOutcome();
        try {
          const report = await collectFullReport();
          const submission = buildIssueSubmission({
            category: effectiveCat,
            itemTitle: titleEl.textContent,
            description: desc,
            images: reportImages,
            report,
          });
          const res = await submitIssueReport(submission, {signal});
          reportOutcome = {
            kind: 'ok',
            mode: res.mode ?? 'github',
            issueNumber: res.issueNumber,
            issueUrl: res.issueUrl,
            savedDir: res.savedDir,
            markdownPath: res.markdownPath,
            imageCount: res.imageCount ?? 0,
            markdown: res.markdown ?? '',
            prefillIssueUrl: res.prefillIssueUrl ?? '',
          };
          reportDescription = '';
          textarea.value = '';
          clearReportImages();
        } catch (err) {
          if (signal.aborted) return;
          reportOutcome = {
            kind: 'err',
            text: `${err?.message ?? err}`,
          };
        } finally {
          reportSubmitting = false;
          submitBtn.disabled = false;
          submitBtn.textContent = '上报';
          syncReportOutcome();
        }
      };

      footBtns.append(cancelBtn, submitBtn);
      reportBodyEl?.replaceChildren(summaryEl, catsWrap, textarea, mediaBar, thumbsEl, previewDetails, resultEl);
      reportFootEl?.replaceChildren(note, footBtns);
      reportDom = {summaryEl, catBtns, textarea, captureBtn, addImgBtn, thumbsEl, resultEl, previewCode, previewDetails};
      renderReportThumbs();
      return reportDom;
    }

    function syncReportOutcome() {
      if (!reportDom) return;
      const {resultEl} = reportDom;
      if (!reportOutcome) {
        resultEl.hidden = true;
        return;
      }
      resultEl.hidden = false;
      resultEl.dataset.kind = reportOutcome.kind;
      if (reportOutcome.kind === 'ok') {
        if (typeof import.meta.env !== 'undefined' && import.meta.env.DEV && reportOutcome.mode === 'local') {
          const pathText = reportOutcome.savedDir || reportOutcome.markdownPath || '.reports/';
          const imgHint = reportOutcome.imageCount > 0 ? `（含 ${reportOutcome.imageCount} 张附图）` : '';
          resultEl.replaceChildren();
          const line = document.createElement('div');
          line.innerHTML = `本地开发上报已保存至 <code>${esc(pathText)}</code>${imgHint}`;
          resultEl.append(line);
          if (reportOutcome.markdown || reportOutcome.prefillIssueUrl) {
            const act = document.createElement('div');
            act.className = 'report-result-actions';
            if (reportOutcome.markdown) {
              const copyBtn = document.createElement('button');
              copyBtn.type = 'button';
              copyBtn.className = 'report-result-btn';
              copyBtn.textContent = '复制 Markdown';
              copyBtn.onclick = () => copyText(reportOutcome.markdown, copyBtn);
              act.append(copyBtn);
            }
            if (reportOutcome.prefillIssueUrl) {
              const prefill = document.createElement('a');
              prefill.href = reportOutcome.prefillIssueUrl;
              prefill.target = '_blank';
              prefill.rel = 'noopener noreferrer';
              prefill.textContent = '预填 GitHub Issue ↗';
              act.append(prefill);
            }
            resultEl.append(act);
          }
        } else {
          const num = reportOutcome.issueNumber ? `#${reportOutcome.issueNumber}` : 'Issue';
          const link = reportOutcome.issueUrl
            ? `<a href="${esc(reportOutcome.issueUrl)}" target="_blank" rel="noopener noreferrer">查看 GitHub ${esc(num)} ↗</a>`
            : esc(num);
          resultEl.innerHTML = `已成功上报至 GitHub！${link}`;
        }
      } else {
        resultEl.textContent = reportOutcome.text;
      }
      resultEl.scrollIntoView?.({block: 'nearest'});
    }

    async function syncReportPreview() {
      const dom = ensureReportDom();
      const effectiveCat = reportCategory ?? defaultReportCategory();
      for (const b of dom.catBtns) {
        b.setAttribute('aria-pressed', String(b.dataset.catId === effectiveCat));
      }
      renderReportThumbs();
      syncReportOutcome();
      const report = await collectFullReport();
      if (signal.aborted) return;
      const logCount = report.renderer?.logs?.length ?? 0;
      const fileCount = report.files?.loadedCount ?? 0;
      dom.summaryEl.innerHTML = `<span>目标 <strong>${esc(titleEl.textContent)}</strong></span>`
        + `<span>环境 <code>${esc(report.environment?.summary ?? '未知')}</code></span>`
        + `<span>文件 <strong>${fileCount}</strong> · 日志 <strong>${logCount}</strong> 条</span>`
        + (report.error ? `<span>异常 <code>${esc(report.error)}</code></span>` : '');
      dom.previewCode.textContent = JSON.stringify(report, null, 2);
    }

    function openReportModal() {
      reportOpen = true;
      if (debugCtx.error && !reportCategory) reportCategory = 'other';
      const dom = ensureReportDom();
      if (reportBackdropEl) reportBackdropEl.hidden = false;
      syncReportPreview();
      dom.textarea.focus({preventScroll: true});
    }

    for (const trigger of [reportBtn, noticeReportBtn]) {
      if (!trigger) continue;
      trigger.hidden = !canReport;
      if (canReport) trigger.onclick = openReportModal;
    }
    if (reportCloseBtn) reportCloseBtn.onclick = () => closeReportModal();
    if (reportBackdropEl) {
      reportBackdropEl.onclick = e => {
        if (e.target === reportBackdropEl) closeReportModal();
      };
      reportBackdropEl.onkeydown = e => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          closeReportModal();
        }
      };
    }

    function refreshDebugViews() {
      if (reportOpen) syncReportPreview();
      if (!debugOpen || signal.aborted) return;
      if (activeDebugTab === 'files') renderDebugFilesPane();
      else if (activeDebugTab === 'model') renderDebugModelPane();
      else if (activeDebugTab === 'env') renderDebugEnvPane();
      else if (activeDebugTab === 'logs') renderDebugLogsPane();
    }

    function syncDebugUi() {
      debugToggle.setAttribute('aria-pressed', String(debugOpen));
      debugPanelEl.hidden = !debugOpen;
      for (const btn of dbgTabBtns) {
        const active = btn.dataset.dbgTab === activeDebugTab;
        btn.setAttribute('aria-selected', String(active));
        btn.setAttribute('aria-pressed', String(active));
      }
      dbgFilesPane.hidden = activeDebugTab !== 'files';
      dbgModelPane.hidden = activeDebugTab !== 'model';
      dbgEnvPane.hidden = activeDebugTab !== 'env';
      if (dbgLogsPane) dbgLogsPane.hidden = activeDebugTab !== 'logs';
      if (debugOpen) refreshDebugViews();
    }

    debugToggle.onclick = () => {
      debugOpen = !debugOpen;
      syncDebugUi();
    };
    for (const btn of dbgTabBtns) {
      btn.onclick = () => {
        if (activeDebugTab === btn.dataset.dbgTab) return;
        activeDebugTab = btn.dataset.dbgTab;
        syncDebugUi();
      };
    }
    dbgSearchInput.oninput = () => {
      fileSearchQuery = dbgSearchInput.value;
      renderDebugFileRows();
    };
    dbgFilesListEl.onclick = e => {
      const copyTarget = e.target.closest('[data-copy]');
      if (!copyTarget) return;
      copyText(copyTarget.dataset.copy, copyTarget, '已复制');
    };
    dbgRefreshBtn.onclick = () => refreshDebugViews();
    dbgCopyBtn.onclick = async () => {
      const report = await collectFullReport();
      await copyText(JSON.stringify(report, null, 2), dbgCopyBtn, '已复制 ✓');
    };

    if (debugOpen) syncDebugUi();
    source.manifest({signal}).then(() => {
      if (debugOpen) refreshDebugViews();
    }).catch(() => {});

    let loadRaf = 0;
    let pendingLoad = null;
    const applyLoading = ({phase, done, total, detail}) => {
      if (signal.aborted) return;
      const view = formatPreviewLoading(phase, done, total, detail);
      loadPill.hidden = !view.active;
      if (!view.active) {
        delete loadPill.dataset.phase;
        return;
      }
      loadPill.dataset.phase = view.phase;
      loadText.textContent = view.text;
      loadDetail.textContent = view.detail;
      loadDetail.hidden = !view.detail;
      if (!view.indeterminate) {
        loadBar.removeAttribute('data-indeterminate');
        loadBar.setAttribute('aria-valuenow', String(view.percent));
        loadBarFill.style.width = `${view.percent}%`;
      } else {
        loadBar.setAttribute('data-indeterminate', '');
        loadBar.removeAttribute('aria-valuenow');
        loadBarFill.style.width = '';
      }
    };
    const setLoading = (phase, done = 0, total = 0, detail = '') => {
      if (signal.aborted) return;
      if (!phase) {
        if (loadRaf) { cancelAnimationFrame(loadRaf); loadRaf = 0; }
        pendingLoad = null;
        applyLoading({phase: null, done: 0, total: 0, detail: ''});
        return;
      }
      const next = {phase, done, total, detail};
      const phaseChanged = pendingLoad?.phase !== phase || loadPill.hidden;
      pendingLoad = next;
      if (phaseChanged) {
        if (loadRaf) { cancelAnimationFrame(loadRaf); loadRaf = 0; }
        applyLoading(next);
        return;
      }
      if (!loadRaf) {
        loadRaf = requestAnimationFrame(() => {
          loadRaf = 0;
          if (pendingLoad) applyLoading(pendingLoad);
        });
      }
    };
    const showNotice = (msg, {reportable = true} = {}) => {
      if (signal.aborted) return;
      noticeText.textContent = msg || '';
      if (noticeReportBtn) noticeReportBtn.hidden = !(canReport && reportable);
      noticeEl.hidden = !msg;
    };

    function clearGpuHealthTimers() {
      for (const id of gpuHealthTimers) clearTimeout(id);
      gpuHealthTimers.clear();
    }
    signal.addEventListener?.('abort', () => {
      if (loadRaf) { cancelAnimationFrame(loadRaf); loadRaf = 0; }
      clearGpuHealthTimers();
    }, {once: true});

    function syncGpuErrorBanner(info) {
      if (signal.aborted || !gpuErrorBanner) return;
      if (!info?.fatal) {
        gpuErrorBanner.hidden = true;
        delete gpuErrorBanner.dataset.gpuErrorCount;
        return;
      }
      lastGpuErrorSig = info.signature;
      if (dismissedGpuErrorSig === info.signature) return;
      gpuErrorHeadline.textContent = info.headline;
      if (info.detail) {
        gpuErrorDetail.textContent = info.errors.length > 1
          ? `${info.detail}（共 ${info.errors.length} 条错误）`
          : info.detail;
        gpuErrorDetail.title = info.errors[0];
        gpuErrorDetail.hidden = false;
      } else {
        gpuErrorDetail.textContent = '';
        gpuErrorDetail.hidden = true;
      }
      gpuErrorBanner.dataset.gpuErrorCount = String(info.errors.length);
      gpuErrorBanner.hidden = false;
    }

    function syncSoftRenderHint() {
      if (signal.aborted || !softRenderHint) return;
      const info = detectSoftwareRendering(webgpuEnvInfo, lastRendererDiag, {
        qualityTier: currentQualityTier,
        autoDowngraded: autoLowApplied && !userChangedQuality,
      });
      if (!info.isSoftware || softRenderDismissed) {
        softRenderHint.hidden = true;
        delete softRenderHint.dataset.adapter;
        delete softRenderHint.dataset.autoLow;
        return;
      }
      softRenderText.textContent = info.message;
      if (info.adapterLabel) softRenderHint.dataset.adapter = info.adapterLabel.toLowerCase();
      else delete softRenderHint.dataset.adapter;
      softRenderHint.dataset.autoLow = String(info.autoLowActive);
      softRenderHint.hidden = false;
    }

    function syncSoftRenderState(diag = null) {
      if (diag) lastRendererDiag = diag;
      const info = detectSoftwareRendering(webgpuEnvInfo, lastRendererDiag, {
        qualityTier: currentQualityTier,
        autoDowngraded: autoLowApplied && !userChangedQuality,
      });
      if (info.isSoftware && !userChangedQuality && applySoftFallbackQuality) {
        applySoftFallbackQuality(lastRendererDiag);
      }
      syncSoftRenderHint();
    }

    async function checkWebGpuHealth() {
      if (signal.aborted || !debugCtx.vp?.getDiagnostics) return;
      const diag = await debugCtx.vp.getDiagnostics({timeoutMs: 1200}).catch(() => null);
      if (signal.aborted || !diag) return;
      if (diag.deviceLoss) markSingletonDeviceLost();
      const info = extractFatalWebGpuErrors(diag);
      syncGpuErrorBanner(info);
      syncSoftRenderState(diag);
      if (info.fatal && debugOpen && activeDebugTab === 'logs') {
        renderDebugLogsPane();
      }
    }

    function scheduleWebGpuHealthCheck() {
      if (signal.aborted) return;
      clearGpuHealthTimers();
      for (const delay of [120, 900]) {
        const id = setTimeout(() => {
          gpuHealthTimers.delete(id);
          checkWebGpuHealth();
        }, delay);
        gpuHealthTimers.add(id);
      }
    }

    if (gpuErrorCopyBtn) {
      gpuErrorCopyBtn.onclick = async () => {
        const report = await collectFullReport();
        await copyText(JSON.stringify(report, null, 2), gpuErrorCopyBtn, '已复制 ✓');
      };
    }
    if (gpuErrorDebugBtn) {
      gpuErrorDebugBtn.onclick = () => {
        debugOpen = true;
        activeDebugTab = 'logs';
        syncDebugUi();
        debugPanelEl?.scrollIntoView?.({behavior: 'smooth', block: 'nearest'});
      };
    }
    if (gpuErrorCloseBtn) {
      gpuErrorCloseBtn.onclick = () => {
        dismissedGpuErrorSig = lastGpuErrorSig;
        gpuErrorBanner.hidden = true;
      };
    }
    if (softRenderEnvBtn) {
      softRenderEnvBtn.onclick = () => {
        debugOpen = true;
        activeDebugTab = 'env';
        syncDebugUi();
        debugPanelEl?.scrollIntoView?.({behavior: 'smooth', block: 'nearest'});
      };
    }
    if (softRenderCloseBtn) {
      softRenderCloseBtn.onclick = () => {
        softRenderDismissed = true;
        softRenderHint.hidden = true;
      };
    }

    const failInitial = err => {
      if (signal.aborted) return;
      if (err?.name === 'NotFoundError') {
        close();
        status.textContent = spec.kind === 'emote'
          ? `「${spec.name}」#${spec.emote} 暂无可用的动作资源。`
          : spec.kind === 'npc'
            ? (err.message || '当前资产库尚未收录该 NPC 的模型资源。')
            : '该物品暂无可用的 3D 资源。';
        return;
      }
      const msg = err?.message ?? String(err);
      debugCtx.error = msg;
      setLoading(null);
      showNotice(`无法加载预览：${msg}`);
      debugOpen = true;
      activeDebugTab = 'env';
      syncDebugUi();
    };

    try {
      if (!navigator.gpu) throw Error('浏览器不支持 WebGPU');
      setLoading('sdk');

      const tOpen0 = performance.now();
      const [sdk] = await Promise.all([import(/* @vite-ignore */ viewportUrl.href), import(/* @vite-ignore */ controlsUrl.href)]);
      const tSdk = performance.now();
      debugCtx.timings.sdkImportMs = tSdk - tOpen0;
      console.log(`[icexiv-preview] import SDK: ${(tSdk - tOpen0).toFixed(1)}ms`);
      signal.throwIfAborted();

      setLoading('meta');

      viewportHandle = await acquireSingletonViewport({stageEl, onRelease: close});
      signal.throwIfAborted();
      const vp = viewportHandle.viewport;
      const transport = document.createElement('icexiv-controls');
      activeTransport = transport;
      transport.target = vp;
      transport.hidden = true;
      footEl.append(transport);
      debugCtx.vp = vp;

      vp.addEventListener('pointerdown', () => { hintEl.toggleAttribute('data-faded', true); }, {once: true, signal});
      vp.addEventListener('loadprogress', ({detail}) => {
        // Optional environment changes finish without a scenechange event.
        if (detail.phase !== 'environment') setLoading(detail.phase, detail.done, detail.total, detail.detail);
      }, {signal});
      vp.addEventListener('error', ({detail}) => {
        const msg = detail?.message ?? String(detail);
        if (/device\s*lost/i.test(msg)) markSingletonDeviceLost();
        debugCtx.error = msg;
        setLoading(null);
        showNotice(msg);
        scheduleWebGpuHealthCheck();
        if (debugOpen) refreshDebugViews();
      }, {signal});
      vp.addEventListener('rendersettingchange', () => scheduleWebGpuHealthCheck(), {signal});
      vp.addEventListener('emptied', () => setLoading(null), {signal});

      // Fetch item metadata & shared actor/stain tables in parallel
      const wearableCapable = isWearableKind(spec.kind);
      const tMeta0 = performance.now();
      const [actors, mountMeta, actionMeta, stains, renderSettings, probedWebgpu] = await Promise.all([
        usesActor(spec.kind) ? source.readJson('_actors.json', {signal}).catch(() => ({})) : Promise.resolve({}),
        spec.kind === 'mount' ? source.readJson(`_mounts/${spec.itemId}.json`, {signal}).catch(() => null) : Promise.resolve(null),
        spec.kind === 'emote' ? loadEmoteProgram(source, spec, {signal}) : Promise.resolve(null),
        ((spec.dyeCount > 0 && ['equipment', 'weapon'].includes(spec.kind)) || wearableCapable) ? loadStains() : Promise.resolve({}),
        discoverRenderSettings(vp),
        probeWebGpuAdapter().catch(() => null),
      ]);
      debugCtx.timings.metaLoadMs = performance.now() - tMeta0;
      debugCtx.actors = actors;
      debugCtx.mountMeta = mountMeta;
      debugCtx.actionMeta = actionMeta;
      debugCtx.stains = stains;
      webgpuEnvInfo = probedWebgpu;
      console.log(`[icexiv-preview] meta (${spec.kind} #${spec.emote ?? spec.itemId ?? ''}): ${debugCtx.timings.metaLoadMs.toFixed(1)}ms`);
      signal.throwIfAborted();

      let hasRenderedOnce = false;
      let imageControls = null;
      applySoftFallbackQuality = (diag = null) => {
        if (userChangedQuality) return;
        const effectiveTier = diag?.gpu?.effectiveTier ?? null;
        const currentMsaa = diag?.gpu?.msaaSamples ?? vp.msaaSamples ?? renderSettings.values?.msaa ?? null;
        const supportsMsaa1 = Boolean(
          renderSettings.capabilities?.settings?.some(
            s => s.id === 'msaa' && Array.isArray(s.values) && s.values.some(v => v.value === 1),
          ) || typeof vp.setMsaaSamples === 'function',
        );
        // When renderer `auto` already settled on `low` and single-sample MSAA, stay coordinated with `auto`.
        if (effectiveTier === 'low' && (currentMsaa == null || currentMsaa <= 1)) {
          autoLowApplied = true;
          return;
        }
        if (!autoLowApplied || currentQualityTier !== 'low') {
          autoLowApplied = true;
          currentQualityTier = 'low';
          if (imageControls) {
            imageControls.setQualityTier('low', {userInitiated: false});
          } else {
            updateFrame(vp, {qualityTier: 'low'});
          }
        }
        if (supportsMsaa1 && currentMsaa !== 1) {
          if (hasRenderedOnce && typeof vp.setRenderSetting === 'function') {
            vp.setRenderSetting('msaa', 1).catch(() => {});
          } else if ('msaaSamples' in vp) {
            try {
              vp.msaaSamples = 1;
              if (renderSettings.values && 'msaa' in renderSettings.values) renderSettings.values.msaa = 1;
            } catch {}
          } else if (typeof vp.setRenderSetting === 'function') {
            vp.setRenderSetting('msaa', 1).catch(() => {});
          }
        }
      };
      syncSoftRenderState(null);

      const caps = describeCapabilities(spec, {actors, mountMeta, stains});
      const canWardrobe = wearableCapable && caps.availRaces.length > 0;
      const pageItemId = Number(spec.itemId ?? 0);
      const pageTitle = titleEl.textContent || spec.name || '';

      let wardrobeState = null;
      let modeChoice = caps.actorOnly ? 'actor' : 'standalone';
      if (canWardrobe) {
        if (spec.kind === 'outfit' && Array.isArray(spec.members) && spec.members.length > 0) {
          const normalizedMembers = spec.members.map(m => normalizeSpecToWearable(m)).filter(Boolean);
          const anchor = normalizedMembers.find(m => m.canonicalSlot === 4) ?? normalizedMembers[0];
          wardrobeState = equipWardrobeSet(createWardrobeState(anchor), normalizedMembers, {anchorItem: anchor}).state;
          modeChoice = 'set';
        } else {
          const initItem = normalizeSpecToWearable(spec, pageTitle);
          wardrobeState = createWardrobeState(initItem);
          modeChoice = openOpts.initialMode === 'actor' ? 'tryon' : 'standalone';
        }
      }

      const state = {
        mode: (canWardrobe && openOpts.initialMode === 'actor') ? 'actor' : (caps.actorOnly ? 'actor' : 'standalone'),
        race: caps.availRaces.some(([id]) => id === '6') ? '6' : (caps.availRaces[0]?.[0] ?? '1'),
        gender: 1,
        subIndex: 0,
        stainIds: [0, 0],
        colorIdx: null,
        extraOn: spec.kind === 'npc',
        weaponStance: spec.kind === 'npc' ? 'stowed' : 'drawn',
        poseId: spec.kind === 'weapon' ? 'battle_idle' : 'idle',
        standaloneExpanded: true,
        wardrobe: (canWardrobe && (caps.actorOnly || openOpts.initialMode === 'actor')) ? wardrobeState : null,
      };
      const initGenders = availableGenders(state.race, {actors, mountMeta});
      if (!initGenders.includes(state.gender)) state.gender = initGenders[0] ?? 0;
      debugCtx.state = state;

      // UI state (inspector defaults to expanded when model sections exist, always toggleable for Scene/Camera)
      let userToggledInspector = null;
      let activeInspectorTab = (canWardrobe && state.mode === 'actor') ? 'wardrobe' : 'model';
      let activeDyeChannel = 0;
      let accessoriesExpanded = false;
      const expandedCandSlots = new Set();
      let rootWardrobeData = null;
      const wardrobeApiCache = new Map();
      const wardrobeResolvedCache = new Map();

      function fetchWardrobeData(itemId) {
        const id = Number(itemId);
        if (!Number.isSafeInteger(id) || id <= 0) return Promise.resolve(null);
        if (wardrobeApiCache.has(id)) return wardrobeApiCache.get(id);
        const url = new URL(`api/items/${id}/wardrobe.json`, root);
        const p = fetch(url, {signal})
          .then(r => (r.ok ? r.json() : null))
          .then(data => {
            if (data) wardrobeResolvedCache.set(id, data);
            return data;
          })
          .catch(() => null);
        wardrobeApiCache.set(id, p);
        return p;
      }

      const shadeBuckets = new Map();
      for (const [id, info] of Object.entries(stains)) {
        const s = Number(info.shade ?? 0);
        if (!shadeBuckets.has(s)) shadeBuckets.set(s, []);
        shadeBuckets.get(s).push({id: Number(id), info});
      }
      for (const list of shadeBuckets.values()) list.sort((a, b) => a.id - b.id);
      const availableShades = SHADE_GROUPS.filter(g => shadeBuckets.has(g.shade));
      let activeShade = availableShades[0]?.shade ?? 2;

      let activeReq;
      let poseReq;
      let commitDebounceTimer = null;
      let pendingCommitApplyPreset = false;
      let currentPreset = 'full';
      let fullCamera;
      let lastSceneControls = null;
      let currentPoseCtx = null;
      let availablePoses = [];
      let poseMenuOpen = false;
      let shotMenuOpen = false;
      let poseListToken = 0;
      let lastPoseHudSig = '';

      signal.addEventListener?.('abort', () => {
        if (commitDebounceTimer) {
          clearTimeout(commitDebounceTimer);
          commitDebounceTimer = null;
        }
      }, {once: true});

      function closeShotMenu() {
        if (!shotMenuOpen) return;
        shotMenuOpen = false;
        if (shotMenuEl) shotMenuEl.hidden = true;
        shotCaretBtn?.setAttribute?.('aria-expanded', 'false');
      }
      function closePoseMenu() {
        if (!poseMenuOpen) return;
        poseMenuOpen = false;
        renderPoseHud();
      }
      const onDocClickForPopovers = e => {
        const path = e.composedPath?.() ?? [];
        if (poseMenuOpen && !path.includes(poseHudEl)) closePoseMenu();
        if (shotMenuOpen && shotWrapEl && !path.includes(shotWrapEl)) closeShotMenu();
      };
      const onDocKeyForPopovers = e => {
        if (e.key === 'Escape') {
          if (poseMenuOpen) {
            e.stopPropagation();
            closePoseMenu();
          }
          if (shotMenuOpen) {
            e.stopPropagation();
            closeShotMenu();
          }
        }
      };
      document.addEventListener?.('pointerdown', onDocClickForPopovers, {signal});
      document.addEventListener?.('keydown', onDocKeyForPopovers, {signal});

      function pickWeaponClipSelection(entityId, preferredRecords, introCandidate) {
        const anim = vp.sceneControls?.animations?.[entityId] ?? lastSceneControls?.animations?.[entityId];
        const clips = anim?.clips ?? [];
        if (!clips.length) return null;
        const target = preferredRecords.find(name => clips.some(c => c.name === name));
        if (!target) return null;
        const intro = introCandidate && clips.some(c => c.name === introCandidate && Number(c.duration) > 0.04)
          ? introCandidate
          : undefined;
        return {target, intro};
      }

      function hasResidentEntity(entityId) {
        const list = vp.sceneControls?.residents ?? lastSceneControls?.residents ?? [];
        return list.some(r => r.entity === entityId && r.count > 0);
      }

      async function refreshAvailablePoses(ctx, sig) {
        const token = ++poseListToken;
        if (!ctx || (ctx.kind !== 'weapon-actor' && ctx.kind !== 'actor-stowed')) {
          availablePoses = [];
          renderPoseHud();
          return;
        }
        try {
          const list = ctx.kind === 'weapon-actor'
            ? await listAvailableActorPoses(source, ctx.clade, {
                stance: state.weaponStance,
                styleInfo: ctx.styleInfo,
                hasSceneSub: ctx.hasSceneSub,
                signal: sig,
              })
            : await listAvailableActorPoses(source, ctx.clade, {
                stance: 'stowed',
                signal: sig,
              });
          if (sig?.aborted || signal.aborted || token !== poseListToken) return;
          availablePoses = list;
          if (list.length > 0 && !list.some(p => p.id === state.poseId)) {
            state.poseId = list[0].id;
          }
          renderPoseHud();
        } catch {
          if (sig?.aborted || signal.aborted || token !== poseListToken) return;
          availablePoses = [];
          renderPoseHud();
        }
      }

      async function applyStandaloneWeaponExpand(nextExpanded) {
        if (state.standaloneExpanded === nextExpanded) return;
        state.standaloneExpanded = nextExpanded;
        renderPoseHud();
        const ctx = currentPoseCtx;
        if (!ctx || ctx.kind !== 'weapon-standalone' || !hasRenderedOnce) {
          await commitScene({applyPreset: false});
          return;
        }
        if (nextExpanded && !ctx.residentLoaded && typeof vp.setEntityResidentEnabled === 'function') {
          // If the weapon wasn't loaded with resident:true initially, rebuild once so resident AVFX mounts exist.
          await commitScene({applyPreset: false});
          return;
        }
        poseReq?.abort();
        poseReq = new AbortController();
        const sig = AbortSignal.any([signal, poseReq.signal]);
        try {
          const entityId = ctx.entityId;
          const tasks = [];
          if (typeof vp.selectEntityAnimation === 'function') {
            const sel = pickWeaponClipSelection(
              entityId,
              nextExpanded ? ['cbbw_id0'] : ['cbnw_id0'],
              nextExpanded ? 'cbbw_activ' : 'cbbw_deact',
            );
            if (sel) {
              tasks.push(vp.selectEntityAnimation(entityId, sel.target, sel.intro ? {introRecord: sel.intro} : undefined));
            }
          }
          if (ctx.isBow && typeof vp.setAttributeVisible === 'function') {
            tasks.push(vp.setAttributeVisible(entityId, 'atr_arrow', nextExpanded));
          }
          if (hasResidentEntity(entityId) && typeof vp.setEntityResidentEnabled === 'function') {
            tasks.push(
              vp.setEntityResidentEnabled(entityId, nextExpanded).then(() => {
                if (nextExpanded) return vp.replayEntityResident?.(entityId);
              }),
            );
          }
          if (tasks.length === 0) {
            await commitScene({applyPreset: false});
            return;
          }
          await Promise.all(tasks);
          if (sig.aborted) return;
          ctx.expanded = nextExpanded;
          renderPoseHud();
          if (debugOpen) refreshDebugViews();
        } catch (err) {
          if (sig.aborted) return;
          await commitScene({applyPreset: false});
        }
      }

      async function applyActorPoseChange({nextStance = state.weaponStance, nextPoseId = state.poseId, stanceChanged = false} = {}) {
        state.weaponStance = nextStance;
        state.poseId = nextPoseId;
        poseMenuOpen = false;
        renderPoseHud();

        const ctx = currentPoseCtx;
        if (!ctx || !hasRenderedOnce || typeof vp.setActorClip !== 'function') {
          await commitScene({applyPreset: false});
          return;
        }

        poseReq?.abort();
        poseReq = new AbortController();
        const sig = AbortSignal.any([signal, poseReq.signal]);

        if (ctx.kind === 'actor-stowed') {
          try {
            const poseDef = STOWED_POSES.find(p => p.id === nextPoseId) ?? STOWED_POSES[0];
            const resolved = await resolveActorPose(source, ctx.clade, {
              style: 'bt_common',
              poseDef,
              includeIntro: true,
              signal: sig,
            });
            if (sig.aborted) return;
            if (!resolved) {
              await commitScene({applyPreset: false});
              return;
            }
            await vp.setActorClip('wearer', {
              pap: resolved.pap,
              poseSklb: resolved.poseSklb,
              record: resolved.record,
              ...(resolved.intro ? {intro: resolved.intro} : {}),
              signal: sig,
            });
            if (sig.aborted) return;
            ctx.activePoseId = resolved.id;
            renderPoseHud();
            if (debugOpen) refreshDebugViews();
          } catch (err) {
            if (sig.aborted) return;
            await commitScene({applyPreset: false});
          }
          return;
        }

        if (ctx.kind !== 'weapon-actor') {
          await commitScene({applyPreset: false});
          return;
        }

        const nextDrawn = nextStance === 'drawn';
        const drawnDefs = ctx.styleInfo ? candidateDrawnPoses(ctx.styleInfo, {hasSceneSub: ctx.hasSceneSub}) : [];
        const poseDef = nextDrawn
          ? (drawnDefs.find(p => p.id === nextPoseId) ?? drawnDefs[0] ?? null)
          : (STOWED_POSES.find(p => p.id === nextPoseId) ?? STOWED_POSES[0]);
        const nextShowSceneSub = Boolean(ctx.hasSceneSub && nextDrawn && poseDef?.showSceneSub);

        // Rebuild scene if entity membership changes (worktable/chair added/removed, offhand hidden/unhidden,
        // or switching to drawn when resident VFX was never loaded).
        const entitySetChanged = Boolean(ctx.showingSceneSub) !== nextShowSceneSub
          || ctx.weapons.some(w => w.hidden)
          || (nextDrawn && !ctx.residentLoaded);
        if (entitySetChanged) {
          await commitScene({applyPreset: false});
          return;
        }

        try {
          const resolvedPose = poseDef
            ? await resolveActorPose(source, ctx.clade, {
                style: nextDrawn ? ctx.styleInfo.style : 'bt_common',
                fallbackStyle: nextDrawn ? ctx.styleInfo.baseStyle : null,
                poseDef,
                includeIntro: !stanceChanged,
                signal: sig,
              })
            : null;
          if (sig.aborted) return;

          const nextAtchState = nextDrawn ? (resolvedPose?.atchState ?? 0) : 1;
          const nextAtts = await Promise.all(ctx.weapons.map(w =>
            resolveWeaponAttachment(source, ctx.clade, w.modelRaw, {
              slotIndex: w.slotIndex,
              state: nextAtchState,
              signal: sig,
            }),
          ));
          if (sig.aborted) return;

          if (nextAtts.some(a => a.hidden)) {
            await commitScene({applyPreset: false});
            return;
          }

          const tasks = [];
          const preferredWeaponRecords = nextDrawn
            ? (resolvedPose?.weaponRecords ?? ['cbbw_id0'])
            : ['cbnw_id0'];
          const introCandidate = stanceChanged ? (nextDrawn ? 'cbbw_activ' : 'cbbw_deact') : null;

          for (let i = 0; i < ctx.weapons.length; i++) {
            const w = ctx.weapons[i];
            const att = nextAtts[i];
            if (typeof vp.setAttachment === 'function') {
              tasks.push(vp.setAttachment(w.id, {parent: 'wearer', anchor: att.anchor, offset: att.offset}));
            }
            if (w.isBow && typeof vp.setAttributeVisible === 'function') {
              tasks.push(vp.setAttributeVisible(w.id, 'atr_arrow', nextDrawn));
            }
            if (typeof vp.selectEntityAnimation === 'function') {
              const sel = pickWeaponClipSelection(w.id, preferredWeaponRecords, introCandidate);
              if (sel) {
                tasks.push(vp.selectEntityAnimation(w.id, sel.target, sel.intro ? {introRecord: sel.intro} : undefined));
              }
            }
            if (stanceChanged && hasResidentEntity(w.id) && typeof vp.setEntityResidentEnabled === 'function') {
              tasks.push(
                vp.setEntityResidentEnabled(w.id, nextDrawn).then(() => {
                  if (nextDrawn) return vp.replayEntityResident?.(w.id);
                }),
              );
            }
          }

          if (resolvedPose) {
            tasks.push(vp.setActorClip('wearer', {
              pap: resolvedPose.pap,
              poseSklb: resolvedPose.poseSklb,
              record: resolvedPose.record,
              ...(resolvedPose.intro ? {intro: resolvedPose.intro} : {}),
              signal: sig,
            }));
          }

          await Promise.all(tasks);
          if (sig.aborted) return;

          ctx.activeStance = nextStance;
          ctx.activePoseId = resolvedPose?.id ?? nextPoseId;
          ctx.activeAtchState = nextAtchState;
          if (stanceChanged) {
            refreshAvailablePoses(ctx, sig);
          } else {
            renderPoseHud();
          }
          if (debugOpen) refreshDebugViews();
        } catch (err) {
          if (sig.aborted) return;
          await commitScene({applyPreset: false});
        }
      }

      function appendPoseMenuControl(container, poses) {
        if (!poses.length) return;
        const active = poses.find(p => p.id === state.poseId) ?? poses[0];
        const wrap = document.createElement('div');
        wrap.className = 'pose-menu-wrap';

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'pose-menu-btn';
        trigger.setAttribute('aria-haspopup', 'listbox');
        trigger.setAttribute('aria-expanded', String(poseMenuOpen));
        trigger.setAttribute('aria-label', `切换动作（当前：${active.label}）`);
        trigger.title = active.label;
        const lbl = document.createElement('span');
        lbl.className = 'pose-menu-label';
        lbl.textContent = active.label;
        const caret = document.createElement('span');
        caret.className = 'pose-caret';
        caret.setAttribute('aria-hidden', 'true');
        caret.textContent = '▾';
        trigger.append(lbl, caret);
        trigger.onclick = e => {
          e.stopPropagation();
          poseMenuOpen = !poseMenuOpen;
          renderPoseHud();
        };
        wrap.append(trigger);

        if (poseMenuOpen) {
          const menu = document.createElement('div');
          menu.className = 'pose-menu';
          menu.setAttribute('role', 'listbox');
          menu.setAttribute('aria-label', '选择姿势或动作');
          for (const opt of poses) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'pose-option';
            btn.setAttribute('role', 'option');
            btn.dataset.poseId = opt.id;
            const selected = opt.id === active.id;
            btn.setAttribute('aria-selected', String(selected));
            const textSpan = document.createElement('span');
            textSpan.textContent = opt.label;
            btn.append(textSpan);
            if (selected) {
              const check = document.createElement('span');
              check.className = 'pose-option-check';
              check.setAttribute('aria-hidden', 'true');
              check.textContent = '✓';
              btn.append(check);
            }
            btn.onclick = e => {
              e.stopPropagation();
              poseMenuOpen = false;
              if (opt.id === state.poseId) {
                renderPoseHud();
                return;
              }
              applyActorPoseChange({nextStance: state.weaponStance, nextPoseId: opt.id, stanceChanged: false});
            };
            menu.append(btn);
          }
          wrap.append(menu);
        }
        container.append(wrap);
      }

      function renderPoseHud() {
        if (!poseHudEl) return;
        const ctx = currentPoseCtx;
        if (!ctx) {
          if (lastPoseHudSig === 'hidden') return;
          lastPoseHudSig = 'hidden';
          poseHudEl.replaceChildren();
          poseHudEl.hidden = true;
          return;
        }

        if (ctx.kind === 'weapon-actor') {
          const sig = `wa|${state.weaponStance}|${state.poseId}|${poseMenuOpen ? 1 : 0}|${availablePoses.map(p => p.id).join(',')}`;
          if (sig === lastPoseHudSig) return;
          lastPoseHudSig = sig;
          poseHudEl.replaceChildren();
          poseHudEl.hidden = false;
          for (const [stanceVal, label] of [['drawn', '拔出'], ['stowed', '收起']]) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.stance = stanceVal;
            btn.textContent = label;
            btn.setAttribute('aria-pressed', String(state.weaponStance === stanceVal));
            btn.onclick = () => {
              if (state.weaponStance === stanceVal) return;
              const defaultPose = stanceVal === 'drawn' ? 'battle_idle' : 'idle';
              applyActorPoseChange({nextStance: stanceVal, nextPoseId: defaultPose, stanceChanged: true});
            };
            poseHudEl.append(btn);
          }
          if (availablePoses.length > 0) {
            const div = document.createElement('span');
            div.className = 'pose-divider';
            poseHudEl.append(div);
            appendPoseMenuControl(poseHudEl, availablePoses);
          }
          return;
        }

        if (ctx.kind === 'actor-stowed') {
          if (availablePoses.length <= 1) {
            if (lastPoseHudSig === 'hidden') return;
            lastPoseHudSig = 'hidden';
            poseHudEl.replaceChildren();
            poseHudEl.hidden = true;
            return;
          }
          const sig = `as|${state.poseId}|${poseMenuOpen ? 1 : 0}|${availablePoses.map(p => p.id).join(',')}`;
          if (sig === lastPoseHudSig) return;
          lastPoseHudSig = sig;
          poseHudEl.replaceChildren();
          poseHudEl.hidden = false;
          appendPoseMenuControl(poseHudEl, availablePoses);
          return;
        }

        if (ctx.kind === 'weapon-standalone') {
          const hasAnimToggle = Boolean(ctx.motionInfo?.records?.has('cbbw_id0') && ctx.motionInfo?.records?.has('cbnw_id0'));
          const hasResidentToggle = Boolean(lastSceneControls?.resident || vp.sceneControls?.resident);
          const canToggle = hasAnimToggle || hasResidentToggle || ctx.isBow;
          if (!canToggle) {
            if (lastPoseHudSig === 'hidden') return;
            lastPoseHudSig = 'hidden';
            poseHudEl.replaceChildren();
            poseHudEl.hidden = true;
            return;
          }
          const sig = `ws|${state.standaloneExpanded ? 1 : 0}`;
          if (sig === lastPoseHudSig) return;
          lastPoseHudSig = sig;
          poseHudEl.replaceChildren();
          poseHudEl.hidden = false;
          for (const [val, label] of [[true, '展开'], [false, '收起']]) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.dataset.expand = val ? 'open' : 'closed';
            btn.textContent = label;
            btn.setAttribute('aria-pressed', String(state.standaloneExpanded === val));
            btn.onclick = () => applyStandaloneWeaponExpand(val);
            poseHudEl.append(btn);
          }
          return;
        }

        if (lastPoseHudSig === 'hidden') return;
        lastPoseHudSig = 'hidden';
        poseHudEl.replaceChildren();
        poseHudEl.hidden = true;
      }

      function syncCameraHud() {
        const showPresets = state.mode === 'actor';
        for (const b of presetBtns) {
          b.hidden = !showPresets;
          b.setAttribute('aria-pressed', String(b.dataset.preset === currentPreset));
        }
        camDivider.hidden = !showPresets;
      }

      for (const b of presetBtns) {
        b.onclick = () => {
          currentPreset = b.dataset.preset;
          syncCameraHud();
          applyCameraPreset(currentPreset);
        };
      }
      async function applyCameraPreset(preset) {
        if (preset === 'back') {
          await vp.setCamera?.({yaw: Math.PI, pitch: 0.1, roll: 0, zoom: 1.0, pan: [0, 0]});
          return;
        }
        await vp.setCameraPreset?.(preset);
        if (preset === 'full' && fullCamera) await vp.setCamera?.(fullCamera);
      }
      camReset.onclick = () => {
        currentPreset = 'full';
        syncCameraHud();
        applyCameraPreset(currentPreset);
      };

      vp.addEventListener('dblclick', () => {
        camReset.click();
      }, {signal});

      vp.addEventListener('keydown', event => {
        if (!fullCamera || event.key !== 'Home') return;
        event.preventDefault();
        event.stopPropagation();
        camReset.click();
      }, {capture: true, signal});

      function isEditableTarget(event) {
        const path = event.composedPath?.() ?? [event.target];
        for (const el of path) {
          if (!el || typeof el !== 'object') continue;
          const tag = String(el.tagName || '').toUpperCase();
          if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return true;
        }
        return false;
      }

      const onDocShortcut = event => {
        if (signal.aborted || reportOpen) return;
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        if (isEditableTarget(event)) return;
        const key = event.key;
        if (state.mode === 'actor' && ['1', '2', '3', '4'].includes(key)) {
          const map = {'1': 'full', '2': 'upper', '3': 'head', '4': 'back'};
          currentPreset = map[key];
          syncCameraHud();
          applyCameraPreset(currentPreset);
          return;
        }
        if (key === 'r' || key === 'R') {
          camReset.click();
          return;
        }
        if (key === ' ') {
          const hasAnim = Number(vp.duration || 0) > 0 || Boolean(lastSceneControls?.playback);
          if (hasAnim && typeof vp.play === 'function' && typeof vp.pause === 'function') {
            event.preventDefault();
            if (vp.paused) vp.play();
            else vp.pause();
          }
          return;
        }
        if (key === 's' || key === 'S') {
          if (hasRenderedOnce && vp?.captureScreenshot) {
            event.preventDefault();
            triggerCaptureShot({transparent: false, clipboard: false});
          }
        }
      };
      document.addEventListener?.('keydown', onDocShortcut, {signal});

      function scheduleCommitScene({applyPreset = false, immediate = false} = {}) {
        pendingCommitApplyPreset = pendingCommitApplyPreset || applyPreset;
        if (commitDebounceTimer) {
          clearTimeout(commitDebounceTimer);
          commitDebounceTimer = null;
        }
        if (immediate) {
          const apply = pendingCommitApplyPreset;
          pendingCommitApplyPreset = false;
          return commitScene({applyPreset: apply});
        }
        commitDebounceTimer = setTimeout(() => {
          commitDebounceTimer = null;
          const apply = pendingCommitApplyPreset;
          pendingCommitApplyPreset = false;
          commitScene({applyPreset: apply});
        }, 60);
      }

      function syncWardrobeToSceneState({weaponChanged = false} = {}) {
        if (!canWardrobe || !wardrobeState) return;
        state.wardrobe = state.mode === 'actor' ? wardrobeState : null;
        const hasWeapon = Boolean(wardrobeState.slots.main || wardrobeState.slots.off);
        if (hasWeapon) {
          if (weaponChanged || currentPoseCtx?.kind !== 'weapon-actor') {
            state.weaponStance = 'drawn';
            state.poseId = 'battle_idle';
          }
        } else if (currentPoseCtx?.kind === 'weapon-actor') {
          state.poseId = 'idle';
        }
        const activeEq = wardrobeState.slots[wardrobeState.activeSlot];
        if (activeEq?.stainIds) state.stainIds = [...activeEq.stainIds];
      }

      function getSetMembers() {
        if (rootWardrobeData?.set?.members?.length >= 2) return rootWardrobeData.set.members;
        if (spec.kind === 'outfit' && Array.isArray(spec.members) && spec.members.length >= 2) {
          return spec.members.map(m => normalizeSpecToWearable(m)).filter(Boolean);
        }
        return null;
      }

      function getSetCount() {
        const members = getSetMembers();
        if (members?.length >= 2) return members.length;
        const hintCount = Number(spec.previewHints?.setCount ?? 0);
        return hintCount >= 2 ? hintCount : 0;
      }

      async function enterFullSetMode() {
        if (!canWardrobe) return;
        let members = getSetMembers();
        if (!members && pageItemId > 0) {
          const data = await fetchWardrobeData(pageItemId);
          if (signal.aborted) return;
          if (data) rootWardrobeData = data;
          members = getSetMembers();
        }
        if (!members?.length) return;
        const wasStandalone = state.mode !== 'actor';
        const anchor = rootWardrobeData?.current ?? normalizeSpecToWearable(spec, pageTitle);
        const res = equipWardrobeSet(wardrobeState, members, {anchorItem: anchor, preserveStains: false});
        wardrobeState = res.state;
        state.mode = 'actor';
        modeChoice = 'set';
        activeInspectorTab = 'wardrobe';
        poseMenuOpen = false;
        syncWardrobeToSceneState();
        renderModeSeg();
        syncCameraHud();
        renderInspector();
        scheduleCommitScene({applyPreset: wasStandalone, immediate: true});
      }

      function renderModeSeg() {
        if (canWardrobe) {
          const setCount = getSetCount();
          modeSeg.hidden = false;
          const btnsHtml = [
            `<button type="button" data-mode="standalone" aria-pressed="${state.mode === 'standalone'}">单件</button>`,
            `<button type="button" data-mode="tryon" aria-pressed="${state.mode === 'actor' && modeChoice !== 'set'}">试穿</button>`,
            ...(setCount >= 2
              ? [`<button type="button" data-mode="set" aria-pressed="${state.mode === 'actor' && modeChoice === 'set'}">整套 (${setCount})</button>`]
              : []),
          ].join('');
          modeSeg.innerHTML = btnsHtml;
          for (const b of modeSeg.querySelectorAll('button')) {
            b.onclick = async () => {
              const target = b.dataset.mode;
              if (target === 'standalone') {
                if (state.mode === 'standalone') return;
                state.mode = 'standalone';
                modeChoice = 'standalone';
                state.wardrobe = null;
                poseMenuOpen = false;
                if (activeInspectorTab === 'wardrobe') activeInspectorTab = 'model';
                renderModeSeg();
                syncCameraHud();
                renderInspector();
                scheduleCommitScene({applyPreset: true, immediate: true});
                return;
              }
              if (target === 'tryon') {
                const wasStandalone = state.mode !== 'actor';
                if (state.mode === 'actor' && modeChoice === 'set') {
                  const keep = rootWardrobeData?.current ?? normalizeSpecToWearable(spec, pageTitle);
                  wardrobeState = clearWardrobe(wardrobeState, keep).state;
                }
                state.mode = 'actor';
                modeChoice = 'tryon';
                activeInspectorTab = 'wardrobe';
                poseMenuOpen = false;
                syncWardrobeToSceneState();
                renderModeSeg();
                syncCameraHud();
                renderInspector();
                scheduleCommitScene({applyPreset: wasStandalone, immediate: true});
                return;
              }
              if (target === 'set') {
                await enterFullSetMode();
              }
            };
          }
          return;
        }

        // Non-wearable try-on (e.g. mount / heldProp)
        if (caps.hasTryOn) {
          modeSeg.hidden = false;
          modeSeg.innerHTML = `<button type="button" data-mode="standalone" aria-pressed="${state.mode === 'standalone'}">单件</button><button type="button" data-mode="actor" aria-pressed="${state.mode === 'actor'}">${caps.tryLabel}</button>`;
          const modeBtns = [...modeSeg.querySelectorAll('button')];
          for (const b of modeBtns) {
            b.onclick = () => {
              if (b.dataset.mode === state.mode) return;
              state.mode = b.dataset.mode;
              poseMenuOpen = false;
              for (const x of modeBtns) x.setAttribute('aria-pressed', String(x === b));
              syncCameraHud();
              renderInspector();
              scheduleCommitScene({applyPreset: true, immediate: true});
            };
          }
        }
      }
      renderModeSeg();

      const inspHeadEl = document.createElement('div');
      inspHeadEl.className = 'insp-head';
      const inspTabSeg = document.createElement('div');
      inspTabSeg.className = 'seg full';
      inspTabSeg.setAttribute('role', 'tablist');
      inspTabSeg.setAttribute('aria-label', '参数分类');
      const inspWardrobeTabBtn = document.createElement('button');
      inspWardrobeTabBtn.type = 'button';
      inspWardrobeTabBtn.setAttribute('role', 'tab');
      inspWardrobeTabBtn.dataset.inspTab = 'wardrobe';
      inspWardrobeTabBtn.textContent = '穿搭';
      inspWardrobeTabBtn.hidden = true;
      const inspModelTabBtn = document.createElement('button');
      inspModelTabBtn.type = 'button';
      inspModelTabBtn.setAttribute('role', 'tab');
      inspModelTabBtn.dataset.inspTab = 'model';
      inspModelTabBtn.textContent = '模型 / 外观';
      const inspSpaceTabBtn = document.createElement('button');
      inspSpaceTabBtn.type = 'button';
      inspSpaceTabBtn.setAttribute('role', 'tab');
      inspSpaceTabBtn.dataset.inspTab = 'space';
      inspSpaceTabBtn.textContent = '场景 / 相机';
      inspTabSeg.append(inspWardrobeTabBtn, inspModelTabBtn, inspSpaceTabBtn);
      inspHeadEl.append(inspTabSeg);

      const inspWardrobePane = document.createElement('div');
      const inspModelPane = document.createElement('div');
      const inspSpacePane = document.createElement('div');
      inspectorEl.replaceChildren(inspHeadEl, inspWardrobePane, inspModelPane, inspSpacePane);

      function makeRangeControl({label, title, min, max, step, defaultValue, format, onInput, onReset, extraHead}) {
        const row = document.createElement('div');
        row.className = 'param-row';
        const head = document.createElement('div');
        head.className = 'param-head';
        const lbl = document.createElement('span');
        lbl.textContent = label;
        if (title) lbl.title = title;
        const right = document.createElement('span');
        right.style.display = 'inline-flex';
        right.style.alignItems = 'center';
        right.style.gap = '5px';
        if (extraHead) right.append(extraHead);
        const valBtn = document.createElement('button');
        valBtn.type = 'button';
        valBtn.className = 'param-val';
        valBtn.title = '点击恢复此项默认值';
        right.append(valBtn);
        head.append(lbl, right);

        const range = document.createElement('input');
        range.type = 'range';
        range.className = 'param-range';
        range.min = String(min);
        range.max = String(max);
        range.step = String(step);
        range.setAttribute('aria-label', label);

        const setValue = raw => {
          const v = Math.max(min, Math.min(max, Number(raw) || 0));
          range.value = String(v);
          const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
          range.style.setProperty('--progress', `${pct.toFixed(1)}%`);
          valBtn.textContent = format(v);
        };
        setValue(defaultValue);

        const reset = () => {
          if (onReset) onReset();
          else {
            setValue(defaultValue);
            onInput(defaultValue);
          }
        };
        range.oninput = () => {
          const v = Number(range.value);
          setValue(v);
          onInput(v);
        };
        range.ondblclick = reset;
        valBtn.onclick = reset;
        row.append(head, range);
        return {row, range, valBtn, setValue};
      }

      // Build persistent Scene + Camera controls in inspSpacePane
      const sceneSec = document.createElement('section');
      sceneSec.className = 'sec';
      const sceneHead = document.createElement('div');
      sceneHead.className = 'sec-head';
      const sceneTitle = document.createElement('h4');
      sceneTitle.className = 'sec-title';
      sceneTitle.textContent = '场景';
      const sceneResetBtn = document.createElement('button');
      sceneResetBtn.type = 'button';
      sceneResetBtn.className = 'sec-reset';
      sceneResetBtn.textContent = '重置';
      sceneResetBtn.title = '恢复默认背景与光照';
      sceneResetBtn.onclick = () => { vp.resetSceneEnvironment?.(); };
      sceneHead.append(sceneTitle, sceneResetBtn);
      sceneSec.append(sceneHead);

      const bgField = document.createElement('div');
      bgField.className = 'field';
      bgField.innerHTML = `<span class="field-label">背景颜色</span>`;
      const bgSwatchesEl = document.createElement('div');
      bgSwatchesEl.className = 'swatch-grid';
      const bgPresetBtns = BACKGROUND_PRESETS.map(p => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = p.checker ? 'swatch checker' : 'swatch';
        if (!p.checker) b.style.background = p.swatch;
        b.title = p.label;
        b.setAttribute('aria-label', p.label);
        b.dataset.bgPreset = p.id;
        b.onclick = () => {
          vp.setSceneEnvironment?.({background: {mode: p.mode, color: p.color}});
        };
        bgSwatchesEl.append(b);
        return {preset: p, btn: b};
      });

      const bgCustomRow = document.createElement('div');
      bgCustomRow.className = 'bg-custom-row';
      const bgColorPill = document.createElement('label');
      bgColorPill.className = 'bg-color-pill';
      const bgColorInput = document.createElement('input');
      bgColorInput.type = 'color';
      bgColorInput.className = 'bg-color-input';
      bgColorInput.value = '#252c31';
      bgColorInput.setAttribute('aria-label', '自定义背景颜色');
      const bgColorText = document.createElement('span');
      bgColorText.textContent = '自定义颜色';
      const bgColorHex = document.createElement('span');
      bgColorHex.className = 'bg-color-hex';
      bgColorHex.style.marginLeft = 'auto';
      bgColorHex.textContent = '默认 #252c31';
      bgColorInput.oninput = () => {
        vp.setSceneEnvironment?.({background: {mode: 'solid', color: bgColorInput.value}});
      };
      bgColorPill.append(bgColorInput, bgColorText, bgColorHex);
      bgCustomRow.append(bgColorPill);
      bgField.append(bgSwatchesEl, bgCustomRow);
      sceneSec.append(bgField);

      const fmtSignedDeg = v => `${Math.round(v) > 0 ? '+' : ''}${Math.round(v)}°`;
      const lightYawCtrl = makeRangeControl({
        label: '平行光方向',
        title: '水平旋转主平行光方向',
        min: -180,
        max: 180,
        step: 1,
        defaultValue: 0,
        format: fmtSignedDeg,
        onInput: deg => vp.setSceneEnvironment?.({lighting: {yaw: deg * DEG_TO_RAD}}),
      });
      const lightKeyCtrl = makeRangeControl({
        label: '主光强度',
        min: 0,
        max: 200,
        step: 5,
        defaultValue: 100,
        format: v => `${Math.round(v)}%`,
        onInput: pct => vp.setSceneEnvironment?.({lighting: {key: pct / 100}}),
      });
      const lightAmbientCtrl = makeRangeControl({
        label: '环境光亮度',
        min: 0,
        max: 200,
        step: 5,
        defaultValue: 100,
        format: v => `${Math.round(v)}%`,
        onInput: pct => vp.setSceneEnvironment?.({lighting: {ambient: pct / 100}}),
      });
      sceneSec.append(lightYawCtrl.row, lightKeyCtrl.row, lightAmbientCtrl.row);

      const onEffectError = error => {
        if (!signal.aborted) showNotice(error?.message ?? String(error));
      };
      const image = createImageControls({
        viewport: vp,
        source: baseSource,
        signal,
        renderSettings,
        makeRangeControl,
        onError: onEffectError,
        initialQualityTier: currentQualityTier,
        onQualityChange: (tier, {userInitiated}) => {
          currentQualityTier = tier;
          if (userInitiated) {
            userChangedQuality = true;
            autoLowApplied = false;
          }
          syncSoftRenderHint();
        },
      });
      imageControls = image;
      const renderSettingsPanel = createRenderSettingsPanel({
        viewport: vp,
        capabilities: {...renderSettings.capabilities, settings: image.remaining},
        values: renderSettings.values,
        onError: onEffectError,
      });
      const advanced = document.createElement('details');
      advanced.className = 'advanced';
      advanced.innerHTML = '<summary class="sec-title">更多渲染设置</summary>';
      advanced.hidden = !image.remaining.length;
      advanced.append(renderSettingsPanel.section);
      signal.addEventListener('abort', () => renderSettingsPanel.destroy(), {once: true});

      const exportField = document.createElement('div');
      exportField.className = 'field';
      exportField.innerHTML = `<span class="field-label">画面导出</span>`;
      const exportBtns = document.createElement('div');
      exportBtns.className = 'export-btns';
      const exportCurBtn = document.createElement('button');
      exportCurBtn.type = 'button';
      exportCurBtn.className = 'export-btn';
      exportCurBtn.textContent = '保存截图';
      exportCurBtn.title = '按当前背景与视角导出 PNG 图片';
      const exportTransBtn = document.createElement('button');
      exportTransBtn.type = 'button';
      exportTransBtn.className = 'export-btn';
      exportTransBtn.textContent = '透明底截图';
      exportTransBtn.title = '临时去除背景并导出透明通道 PNG 图片';

      let exportingShot = false;
      const triggerCaptureShot = async ({transparent = false, clipboard = false} = {}) => {
        if (exportingShot || !vp?.captureScreenshot) return;
        exportingShot = true;
        closeShotMenu();
        syncSpaceSceneUi();
        try {
          const blob = await vp.captureScreenshot({
            type: 'image/png',
            ...(transparent ? {background: 'transparent'} : {}),
          });
          if (signal.aborted) return;
          if (clipboard) {
            if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
              throw Error('当前浏览器不支持复制图片到剪贴板，请使用下载 PNG');
            }
            await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]);
            showNotice('截图已复制到剪贴板。', {reportable: false});
            return;
          }
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const baseId = spec.itemId ?? (spec.npcId ? `npc-${spec.npcId}` : null) ?? spec.kind ?? 'preview';
          a.href = url;
          a.download = `icexiv-${baseId}${transparent ? '-transparent' : ''}.png`;
          document.body?.append?.(a);
          a.click();
          a.remove?.();
          setTimeout(() => URL.revokeObjectURL?.(url), 2000);
        } catch (err) {
          showNotice(`导出截图失败：${err?.message ?? err}`, {reportable: false});
        } finally {
          exportingShot = false;
          syncSpaceSceneUi();
        }
      };
      exportCurBtn.onclick = () => triggerCaptureShot({transparent: false});
      exportTransBtn.onclick = () => triggerCaptureShot({transparent: true});
      if (shotMainBtn) shotMainBtn.onclick = () => triggerCaptureShot({transparent: false});
      if (shotCaretBtn) {
        shotCaretBtn.onclick = e => {
          e.stopPropagation();
          shotMenuOpen = !shotMenuOpen;
          if (shotMenuEl) shotMenuEl.hidden = !shotMenuOpen;
          shotCaretBtn.setAttribute('aria-expanded', String(shotMenuOpen));
        };
      }
      if (shotMenuEl) {
        for (const itemBtn of shotMenuEl.querySelectorAll('[data-shot]')) {
          itemBtn.onclick = e => {
            e.stopPropagation();
            const action = itemBtn.dataset.shot;
            if (action === 'transparent') triggerCaptureShot({transparent: true});
            else if (action === 'clipboard') triggerCaptureShot({transparent: false, clipboard: true});
            else triggerCaptureShot({transparent: false});
          };
        }
      }
      exportBtns.append(exportCurBtn, exportTransBtn);
      exportField.append(exportBtns);
      sceneSec.append(exportField);

      // Camera Section
      const camSec = document.createElement('section');
      camSec.className = 'sec';
      const camHead = document.createElement('div');
      camHead.className = 'sec-head';
      const camTitle = document.createElement('h4');
      camTitle.className = 'sec-title';
      camTitle.textContent = '相机';
      const camSecResetBtn = document.createElement('button');
      camSecResetBtn.type = 'button';
      camSecResetBtn.className = 'sec-reset';
      camSecResetBtn.textContent = '复位视角';
      camSecResetBtn.title = '复位全部相机旋转、缩放与平移 (Home)';
      camSecResetBtn.onclick = camReset.onclick;
      camHead.append(camTitle, camSecResetBtn);
      camSec.append(camHead);

      const camYawCtrl = makeRangeControl({
        label: '水平旋转 (Yaw)',
        min: -180,
        max: 180,
        step: 1,
        defaultValue: 20,
        format: fmtSignedDeg,
        onInput: deg => vp.setCamera?.({yaw: deg * DEG_TO_RAD}),
        onReset: () => vp.setCamera?.({yaw: 0.35}),
      });
      const camPitchCtrl = makeRangeControl({
        label: '俯仰角 (Pitch)',
        min: -77,
        max: 77,
        step: 1,
        defaultValue: 6,
        format: fmtSignedDeg,
        onInput: deg => vp.setCamera?.({pitch: deg * DEG_TO_RAD}),
        onReset: () => vp.setCamera?.({pitch: 0.1}),
      });

      const rollQuick = document.createElement('span');
      rollQuick.className = 'quick-chips';
      for (const [deg, text] of [[-90, '-90°'], [90, '+90°']]) {
        const qb = document.createElement('button');
        qb.type = 'button';
        qb.className = 'quick-chip';
        qb.textContent = text;
        qb.title = `绕屏幕法线旋转 ${text}`;
        qb.onclick = () => vp.setCamera?.({roll: deg * DEG_TO_RAD});
        rollQuick.append(qb);
      }
      const camRollCtrl = makeRangeControl({
        label: '画面旋转 (Roll)',
        title: '绕垂直于屏幕的轴旋转画面',
        min: -180,
        max: 180,
        step: 1,
        defaultValue: 0,
        format: fmtSignedDeg,
        extraHead: rollQuick,
        onInput: deg => vp.setCamera?.({roll: deg * DEG_TO_RAD}),
        onReset: () => vp.setCamera?.({roll: 0}),
      });
      const camZoomCtrl = makeRangeControl({
        label: '缩放 (Zoom)',
        min: 0.35,
        max: 4.5,
        step: 0.05,
        defaultValue: 1,
        format: v => `${Number(v).toFixed(2)}×`,
        onInput: z => vp.setCamera?.({zoom: z}),
        onReset: () => vp.setCamera?.({zoom: 1}),
      });
      const camPanXCtrl = makeRangeControl({
        label: '水平平移 (X)',
        min: -1.5,
        max: 1.5,
        step: 0.02,
        defaultValue: 0,
        format: v => `${v > 0.005 ? '+' : ''}${Number(v).toFixed(2)}`,
        onInput: x => {
          const py = vp.getCamera?.()?.pan?.[1] ?? 0;
          vp.setCamera?.({pan: [x, py]});
        },
        onReset: () => {
          const py = vp.getCamera?.()?.pan?.[1] ?? 0;
          vp.setCamera?.({pan: [0, py]});
        },
      });
      const camPanYCtrl = makeRangeControl({
        label: '垂直平移 (Y)',
        min: -1.5,
        max: 1.5,
        step: 0.02,
        defaultValue: 0,
        format: v => `${v > 0.005 ? '+' : ''}${Number(v).toFixed(2)}`,
        onInput: y => {
          const px = vp.getCamera?.()?.pan?.[0] ?? 0;
          vp.setCamera?.({pan: [px, y]});
        },
        onReset: () => {
          const px = vp.getCamera?.()?.pan?.[0] ?? 0;
          vp.setCamera?.({pan: [px, 0]});
        },
      });
      camSec.append(
        camYawCtrl.row,
        camPitchCtrl.row,
        camRollCtrl.row,
        camZoomCtrl.row,
        camPanXCtrl.row,
        camPanYCtrl.row,
      );
      inspSpacePane.append(image.section, sceneSec, advanced, camSec);

      function syncSpaceSceneUi() {
        const env = vp?.getSceneEnvironment?.() ?? {
          background: {mode: 'studio', color: '#252c31'},
          lighting: {yaw: 0, key: 1, ambient: 1},
        };
        const {mode, color} = env.background;
        const normColor = String(color || '#252c31').toLowerCase();
        for (const {preset, btn} of bgPresetBtns) {
          const matched = preset.mode === 'transparent'
            ? mode === 'transparent'
            : preset.mode === 'studio'
              ? mode === 'studio'
              : (mode === 'solid' && normColor === preset.color.toLowerCase());
          btn.setAttribute('aria-pressed', String(matched));
        }
        if (/^#[0-9a-f]{6}$/i.test(normColor)) bgColorInput.value = normColor;
        bgColorHex.textContent = mode === 'transparent'
          ? '透明棋盘格'
          : mode === 'studio'
            ? `默认 ${normColor}`
            : normColor;

        const ly = env.lighting?.yaw ?? 0;
        const lk = env.lighting?.key ?? 1;
        const la = env.lighting?.ambient ?? 1;
        lightYawCtrl.setValue(Math.round(wrapDeg180(ly)));
        lightKeyCtrl.setValue(Math.round(lk * 100));
        lightAmbientCtrl.setValue(Math.round(la * 100));

        image.probe.value = env.probe?.mode ?? 'procedural';
        const isDefaultScene = mode === 'studio'
          && image.probe.value === 'procedural'
          && Math.abs(ly) < 1e-3
          && Math.abs(lk - 1) < 1e-3
          && Math.abs(la - 1) < 1e-3;
        sceneResetBtn.disabled = isDefaultScene;
        const canShot = hasRenderedOnce && !exportingShot && Boolean(vp?.captureScreenshot);
        exportCurBtn.disabled = !canShot;
        exportTransBtn.disabled = !canShot;
        if (shotMainBtn) shotMainBtn.disabled = !canShot;
        if (shotCaretBtn) shotCaretBtn.disabled = !canShot;
      }

      function syncSpaceCameraUi() {
        const cam = vp?.getCamera?.() ?? {yaw: 0.35, pitch: 0.1, roll: 0, zoom: 1, pan: [0, 0]};
        camYawCtrl.setValue(Math.round(wrapDeg180(cam.yaw)));
        camPitchCtrl.setValue(Math.round((cam.pitch ?? 0) * RAD_TO_DEG));
        camRollCtrl.setValue(Math.round(wrapDeg180(cam.roll ?? 0)));
        camZoomCtrl.setValue(Number((cam.zoom ?? 1).toFixed(2)));
        camPanXCtrl.setValue(Number((cam.pan?.[0] ?? 0).toFixed(2)));
        camPanYCtrl.setValue(Number((cam.pan?.[1] ?? 0).toFixed(2)));

        const isDefaultCam = Math.abs(wrapDeg180(cam.yaw - 0.35)) < 0.5
          && Math.abs((cam.pitch ?? 0) - 0.1) < 0.01
          && Math.abs(cam.roll ?? 0) < 0.01
          && Math.abs((cam.zoom ?? 1) - 1) < 0.02
          && Math.abs(cam.pan?.[0] ?? 0) < 0.01
          && Math.abs(cam.pan?.[1] ?? 0) < 0.01;
        camSecResetBtn.disabled = isDefaultCam;
      }

      let openByDefault = false;
      function syncInspectorVisibility() {
        const showWardrobeTab = canWardrobe && state.mode === 'actor';
        inspWardrobeTabBtn.hidden = !showWardrobeTab;
        inspModelTabBtn.textContent = showWardrobeTab ? '外观' : '模型 / 外观';
        inspSpaceTabBtn.textContent = showWardrobeTab ? '场景' : '场景 / 相机';
        if (!showWardrobeTab && activeInspectorTab === 'wardrobe') {
          activeInspectorTab = 'model';
        }
        if (mobileSlotStripEl) {
          mobileSlotStripEl.hidden = !showWardrobeTab;
        }

        for (const [btn, id] of [[inspWardrobeTabBtn, 'wardrobe'], [inspModelTabBtn, 'model'], [inspSpaceTabBtn, 'space']]) {
          const active = activeInspectorTab === id;
          btn.setAttribute('aria-selected', String(active));
          btn.setAttribute('aria-pressed', String(active));
        }
        inspWardrobePane.hidden = activeInspectorTab !== 'wardrobe';
        inspModelPane.hidden = activeInspectorTab !== 'model';
        inspSpacePane.hidden = activeInspectorTab !== 'space';

        const openNow = userToggledInspector !== null
          ? userToggledInspector
          : (openByDefault || activeInspectorTab === 'space' || showWardrobeTab);
        inspectorToggle.hidden = false;
        inspectorToggle.setAttribute('aria-pressed', String(openNow));
        inspectorEl.hidden = !openNow;
        bodyEl.dataset.inspector = openNow ? 'open' : 'closed';
        if (openNow && activeInspectorTab === 'space') {
          syncSpaceSceneUi();
          syncSpaceCameraUi();
        }
      }

      inspWardrobeTabBtn.onclick = () => {
        if (activeInspectorTab === 'wardrobe') return;
        inspectorEl.scrollTop = 0;
        activeInspectorTab = 'wardrobe';
        syncInspectorVisibility();
      };
      inspModelTabBtn.onclick = () => {
        if (activeInspectorTab === 'model') return;
        inspectorEl.scrollTop = 0;
        activeInspectorTab = 'model';
        syncInspectorVisibility();
      };
      inspSpaceTabBtn.onclick = () => {
        if (activeInspectorTab === 'space') return;
        inspectorEl.scrollTop = 0;
        activeInspectorTab = 'space';
        syncInspectorVisibility();
      };

      vp.addEventListener('camerachange', () => {
        syncSpaceCameraUi();
        if (debugOpen && activeDebugTab === 'model') renderDebugModelPane();
      }, {signal});
      vp.addEventListener('environmentchange', () => {
        syncSpaceSceneUi();
        if (debugOpen && activeDebugTab === 'model') renderDebugModelPane();
      }, {signal});
      syncSpaceSceneUi();
      syncSpaceCameraUi();

      const effects = document.createElement('section');
      effects.className = 'sec';
      const wet = effectSelect('湿身', {0: '干燥', 1: '雨湿'}, '0',
        value => updateFrame(vp, {wetness: Number(value)}), onEffectError);
      const combat = effectSelect('战斗状态', {
        '': '正常', hitFlash: '受击闪白', frozen: '冰冻', petrified: '石化', stealth: '隐身', metallize: '金属化',
      }, '', async kind => {
        state.combatStatus = kind;
        await commitScene();
      }, onEffectError);
      const visor = document.createElement('button');
      visor.type = 'button';
      visor.className = 'pill-toggle';
      visor.textContent = '切换面罩';
      visor.title = '切换头盔机关 (/visor)';
      visor.setAttribute('aria-pressed', 'false');
      visor.hidden = true;
      visor.onclick = async () => {
        visor.disabled = true;
        try {
          const enabled = !state.visorEnabled;
          await vp.setVisor(visor.dataset.entity, enabled, false);
          state.visorEnabled = enabled;
          visor.setAttribute('aria-pressed', String(enabled));
          if (canWardrobe && state.mode === 'actor') renderInspector();
        } catch (error) {
          onEffectError(error);
        } finally {
          visor.disabled = false;
        }
      };
      effects.append(visor, wet.row, combat.row);

      function renderInspector() {
        inspModelPane.replaceChildren(effects);
        let sectionCount = 0;

        // Section 1: Item parts / variants (weapon try-on mounts paired weapons together, so hide subLabels there)
        const showSubLabels = caps.subLabels && !(spec.kind === 'weapon' && state.mode === 'actor');
        const variantGroups = Object.entries(lastSceneControls?.variants ?? {}).filter(([, opts]) => opts.length > 1);
        if (showSubLabels || variantGroups.length) {
          const sec = document.createElement('section');
          sec.className = 'sec';
          sec.innerHTML = `<h4 class="sec-title">模型形态</h4>`;

          if (showSubLabels) {
            const field = document.createElement('div');
            field.className = 'field';
            if (caps.subLabels.length <= 3) {
              const seg = document.createElement('div');
              seg.className = 'seg full';
              seg.setAttribute('role', 'group');
              caps.subLabels.forEach((lbl, i) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.textContent = lbl;
                btn.setAttribute('aria-pressed', String(state.subIndex === i));
                btn.onclick = () => {
                  if (state.subIndex === i) return;
                  state.subIndex = i;
                  renderInspector();
                  commitScene({applyPreset: false});
                };
                seg.append(btn);
              });
              field.append(seg);
            } else {
              const sel = document.createElement('select');
              sel.className = 'select';
              sel.setAttribute('aria-label', '选择部件');
              caps.subLabels.forEach((lbl, i) => sel.add(new Option(lbl, String(i))));
              sel.value = String(state.subIndex);
              sel.onchange = () => {
                state.subIndex = Number(sel.value);
                commitScene({applyPreset: false});
              };
              field.append(sel);
            }
            sec.append(field);
          }

          if (variantGroups.length > 0) {
            for (const [entity, opts] of variantGroups) {
              const field = document.createElement('div');
              field.className = 'field';
              const sel = document.createElement('select');
              sel.className = 'select';
              sel.setAttribute('aria-label', entity);
              for (const o of opts) sel.add(new Option(o.label, o.id));
              sel.value = lastSceneControls.selected?.variants?.[entity] ?? opts[0].id;
              sel.onchange = () => vp.selectVariant(entity, sel.value).catch(e => showNotice(e.message));
              field.append(sel);
              sec.append(field);
            }
          }

          inspModelPane.append(sec);
          sectionCount++;
        }

        // Helper: reusable visual dye swatch picker (used by both standalone and per-slot wardrobe)
        function buildDyePicker({title = '染色', channels, stainIds, onChange, extraTools = null}) {
          const sec = document.createElement('section');
          sec.className = 'sec';
          const head = document.createElement('div');
          head.className = 'wd-dye-bar';
          const h4 = document.createElement('h4');
          h4.className = 'sec-title';
          h4.textContent = title;
          head.append(h4);
          if (extraTools) head.append(extraTools);
          sec.append(head);

          if (activeDyeChannel >= channels) activeDyeChannel = 0;

          const slotsEl = document.createElement('div');
          slotsEl.className = 'dye-slots';
          for (let ch = 0; ch < channels; ch++) {
            const sid = stainIds[ch] ?? 0;
            const info = sid ? stains[String(sid)] : null;
            const slotBtn = document.createElement('button');
            slotBtn.type = 'button';
            slotBtn.className = 'dye-slot';
            slotBtn.dataset.dyeChannel = String(ch);
            slotBtn.setAttribute('aria-pressed', String(activeDyeChannel === ch));
            const dot = document.createElement('span');
            dot.className = 'dye-dot';
            if (info?.color) dot.style.background = info.color;
            const lbl = document.createElement('span');
            lbl.className = 'dye-slot-label';
            lbl.textContent = channels > 1 ? `${ch + 1}: ${stainDisplayName(sid, info)}` : stainDisplayName(sid, info);
            slotBtn.append(dot, lbl);
            if (sid) {
              const clr = document.createElement('span');
              clr.className = 'dye-clear';
              clr.textContent = '×';
              clr.title = '恢复原色';
              clr.onclick = e => {
                e.stopPropagation();
                onChange(ch, 0);
              };
              slotBtn.append(clr);
            }
            slotBtn.onclick = () => {
              activeDyeChannel = ch;
              const cur = stainIds[ch];
              if (cur && stains[String(cur)]) activeShade = Number(stains[String(cur)].shade ?? activeShade);
              renderInspector();
            };
            slotsEl.append(slotBtn);
          }
          sec.append(slotsEl);

          const shadeTabs = document.createElement('div');
          shadeTabs.className = 'shade-tabs';
          for (const g of availableShades) {
            const tb = document.createElement('button');
            tb.type = 'button';
            tb.textContent = g.label;
            tb.setAttribute('aria-pressed', String(activeShade === g.shade));
            tb.onclick = () => { activeShade = g.shade; renderInspector(); };
            shadeTabs.append(tb);
          }
          sec.append(shadeTabs);

          const grid = document.createElement('div');
          grid.className = 'swatch-grid';
          const currentStain = stainIds[activeDyeChannel] ?? 0;

          const origBtn = document.createElement('button');
          origBtn.type = 'button';
          origBtn.className = 'swatch original';
          origBtn.title = '原色';
          origBtn.setAttribute('aria-label', '原色');
          origBtn.setAttribute('aria-pressed', String(currentStain === 0));
          origBtn.onclick = () => {
            if ((stainIds[activeDyeChannel] ?? 0) === 0) return;
            onChange(activeDyeChannel, 0);
          };
          grid.append(origBtn);

          for (const {id, info} of (shadeBuckets.get(activeShade) ?? [])) {
            const sw = document.createElement('button');
            sw.type = 'button';
            sw.className = 'swatch';
            sw.style.background = info.color;
            sw.title = `${stainDisplayName(id, info)} (${info.color})`;
            sw.setAttribute('aria-label', stainDisplayName(id, info));
            sw.setAttribute('aria-pressed', String(currentStain === id));
            sw.onclick = () => {
              if ((stainIds[activeDyeChannel] ?? 0) === id) return;
              onChange(activeDyeChannel, id);
            };
            grid.append(sw);
          }
          sec.append(grid);
          return sec;
        }

        // Section 2: Visual Dye Swatch Picker (shown in Model tab when NOT in multi-slot Wardrobe actor mode)
        if (caps.dyeChannels > 0 && !(canWardrobe && state.mode === 'actor')) {
          const dyeSec = buildDyePicker({
            title: '染色',
            channels: caps.dyeChannels,
            stainIds: state.stainIds,
            onChange: (ch, id) => {
              state.stainIds = [...state.stainIds];
              state.stainIds[ch] = id;
              if (wardrobeState && wardrobeState.slots[wardrobeState.activeSlot]) {
                wardrobeState = setSlotStain(wardrobeState, wardrobeState.activeSlot, ch, id).state;
              }
              renderInspector();
              const updates = buildStainUpdates({
                mode: state.mode,
                slotKey: wardrobeState?.activeSlot,
                wardrobe: null,
                stainIds: state.stainIds,
              });
              applyStainUpdate({
                viewport: vp,
                updates,
                scene: debugCtx.scene,
                fallback: () => scheduleCommitScene({applyPreset: false}),
              }).then(res => {
                if (res?.incremental) debugCtx.incremental.stainHits++;
                else debugCtx.incremental.stainFallbacks++;
              });
            },
          });
          inspModelPane.append(dyeSec);
          sectionCount++;
        }

        // Render Wardrobe Tab & Mobile Slot Strip when in wearable actor mode
        if (canWardrobe && state.mode === 'actor' && wardrobeState) {
          renderWardrobeUi(buildDyePicker);
        } else {
          inspWardrobePane.replaceChildren();
          mobileSlotStripEl?.replaceChildren();
        }

        // Section 3: Actor / Try-On / Customize
        if (state.mode === 'actor' && caps.availRaces.length) {
          const sec = document.createElement('section');
          sec.className = 'sec';
          sec.innerHTML = `<h4 class="sec-title">${caps.customizeKind ? '角色外观' : spec.kind === 'emote' ? '演示角色' : '试穿角色'}</h4>`;

          const raceField = document.createElement('div');
          raceField.className = 'field';
          raceField.innerHTML = `<span class="field-label">种族</span>`;
          const raceSel = document.createElement('select');
          raceSel.className = 'select';
          raceSel.setAttribute('aria-label', '预览种族');
          for (const [id, label] of caps.availRaces) raceSel.add(new Option(label, id));
          raceSel.value = state.race;
          raceSel.onchange = () => {
            state.race = raceSel.value;
            const opts = availableGenders(state.race, {actors, mountMeta});
            if (!opts.includes(state.gender)) state.gender = opts[0] ?? 0;
            renderInspector();
            commitScene({applyPreset: false});
          };
          raceField.append(raceSel);
          sec.append(raceField);

          const genderField = document.createElement('div');
          genderField.className = 'field';
          genderField.innerHTML = `<span class="field-label">性别</span>`;
          const gSeg = document.createElement('div');
          gSeg.className = 'seg full';
          gSeg.setAttribute('role', 'group');
          const availG = availableGenders(state.race, {actors, mountMeta});
          for (const [val, lbl] of [[0, '男'], [1, '女']]) {
            const gb = document.createElement('button');
            gb.type = 'button';
            gb.textContent = lbl;
            gb.disabled = !availG.includes(val);
            gb.setAttribute('aria-pressed', String(state.gender === val));
            gb.onclick = () => {
              if (gb.disabled || state.gender === val) return;
              state.gender = val;
              renderInspector();
              commitScene({applyPreset: false});
            };
            gSeg.append(gb);
          }
          genderField.append(gSeg);
          sec.append(genderField);

          if (caps.customizeKind) {
            const isPaint = caps.customizeKind === 'facepaint';
            const presets = isPaint ? PAINT_PRESETS : HAIR_PRESETS;
            const colorField = document.createElement('div');
            colorField.className = 'field';
            colorField.innerHTML = `<span class="field-label">${isPaint ? '面妆颜色' : '发色'}</span>`;
            const swGrid = document.createElement('div');
            swGrid.className = 'preset-swatches';
            for (const p of presets) {
              const sb = document.createElement('button');
              sb.type = 'button';
              sb.className = 'swatch';
              sb.style.background = p.color;
              sb.title = p.label;
              sb.setAttribute('aria-label', p.label);
              const activeVal = isPaint ? (state.colorIdx ?? 0) : state.colorIdx;
              sb.setAttribute('aria-pressed', String(activeVal === p.value));
              sb.onclick = () => {
                state.colorIdx = p.value;
                renderInspector();
                commitScene({applyPreset: false});
              };
              swGrid.append(sb);
            }
            colorField.append(swGrid);
            sec.append(colorField);

            const extraRow = document.createElement('div');
            extraRow.className = 'toggle-row';
            const extraLbl = document.createElement('span');
            extraLbl.className = 'field-label';
            extraLbl.textContent = isPaint ? '左右翻转' : '挑染效果';
            const extraBtn = document.createElement('button');
            extraBtn.type = 'button';
            extraBtn.className = 'pill-toggle';
            extraBtn.textContent = state.extraOn ? '已开启' : '未开启';
            extraBtn.setAttribute('aria-pressed', String(state.extraOn));
            extraBtn.onclick = () => {
              state.extraOn = !state.extraOn;
              renderInspector();
              commitScene({applyPreset: false});
            };
            extraRow.append(extraLbl, extraBtn);
            sec.append(extraRow);
          }

          inspModelPane.append(sec);
          sectionCount++;
        }

        if (caps.hasWeapons) {
          const sec = document.createElement('section');
          sec.className = 'sec';
          sec.innerHTML = '<h4 class="sec-title">NPC 装备</h4>';
          const row = document.createElement('div');
          row.className = 'toggle-row';
          const lbl = document.createElement('span');
          lbl.className = 'field-label';
          lbl.textContent = '展示武器';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'pill-toggle';
          btn.textContent = state.extraOn ? '已开启' : '未开启';
          btn.setAttribute('aria-pressed', String(state.extraOn));
          btn.onclick = () => {
            state.extraOn = !state.extraOn;
            renderInspector();
            commitScene({applyPreset: false});
          };
          row.append(lbl, btn);
          sec.append(row);
          inspModelPane.append(sec);
          sectionCount++;
        }

        openByDefault = sectionCount > 0 || !visor.hidden || (canWardrobe && state.mode === 'actor');
        syncInspectorVisibility();
      }

      function applyWardrobeUpdate(nextWardrobe, {notices = [], weaponChanged = false, immediate = false, stainOnlySlots = null} = {}) {
        const prevWardrobe = wardrobeState;
        wardrobeState = nextWardrobe;
        syncWardrobeToSceneState({weaponChanged});
        renderModeSeg();
        renderInspector();
        if (notices.length > 0) showNotice(notices.join('；'), {reportable: false});
        const fallback = () => scheduleCommitScene({applyPreset: false, immediate});
        if (Array.isArray(stainOnlySlots) && stainOnlySlots.length > 0 && hasRenderedOnce && state.mode === 'actor') {
          const updates = [];
          for (const sk of stainOnlySlots) {
            const eq = wardrobeState?.slots?.[sk];
            if (!eq) continue;
            updates.push(...buildStainUpdates({
              mode: state.mode,
              slotKey: sk,
              wardrobe: wardrobeState,
              stainIds: eq.stainIds ?? [0, 0],
            }));
          }
          return applyStainUpdate({viewport: vp, updates, scene: debugCtx.scene, fallback}).then(res => {
            if (res?.incremental) {
              debugCtx.incremental.stainHits++;
              console.log(`[icexiv-preview] hot-stain incremental=true slots=${stainOnlySlots.join(',')}`);
            } else {
              debugCtx.incremental.stainFallbacks++;
            }
            return res;
          });
        }
        const actorKey = `${state.race}-${state.gender}`;
        const clade = actors[actorKey]?.sklb?.split('/')[2];
        const raceCode = Number(clade?.slice(1)) || (state.gender === 1 ? 201 : 101);
        return commitWardrobeDelta({
          viewport: vp,
          prevWardrobe,
          nextWardrobe,
          mode: state.mode,
          hasRenderedOnce,
          weaponChanged,
          scene: debugCtx.scene,
          signal,
          checkPieceAvailable: piece => equipmentAvailable(source, piece, raceCode, state.gender, signal),
          onHeadChanged: async ({visorSupported} = {}) => {
            if (signal.aborted) return;
            if (typeof visorSupported === 'boolean') {
              visor.hidden = !visorSupported;
              if (visorSupported) {
                visor.dataset.entity = 'wearer';
                visor.setAttribute('aria-pressed', String(Boolean(state.visorEnabled)));
              } else {
                delete visor.dataset.entity;
                state.visorEnabled = false;
                visor.setAttribute('aria-pressed', 'false');
              }
              renderInspector();
              return;
            }
            if (!debugCtx.scene) return;
            const entity = await visorTarget(debugCtx.scene, baseSource, signal);
            if (signal.aborted) return;
            visor.hidden = !entity;
            if (entity) {
              visor.dataset.entity = entity;
              visor.setAttribute('aria-pressed', String(Boolean(state.visorEnabled)));
            } else {
              delete visor.dataset.entity;
              state.visorEnabled = false;
              visor.setAttribute('aria-pressed', 'false');
            }
            renderInspector();
          },
          fallback,
        }).then(res => {
          if (res?.skippedMissingAsset) {
            showNotice(`当前资产库暂无「${res.itemName}」模型，已跳过该部位渲染。`, {reportable: false});
            console.log(`[icexiv-preview] hot-slot skipped-missing slot=${res.slotKey}->${res.sdkSlot ?? ''}`);
          } else if (res?.incremental) {
            debugCtx.incremental.slotHits++;
            console.log(`[icexiv-preview] hot-slot incremental=true slot=${res.slotKey}->${res.sdkSlot ?? ''}`);
          } else {
            debugCtx.incremental.slotFallbacks++;
          }
          return res;
        });
      }

      function renderWardrobeUi(buildDyePicker) {
        const lockedMap = getLockedSlots(wardrobeState);
        const setMembers = getSetMembers();
        const setTitle = rootWardrobeData?.set?.title
          || spec.previewHints?.setTitle
          || rootWardrobeData?.weaponSeries?.title
          || (spec.kind === 'outfit' ? pageTitle : '');

        // 1. Mobile horizontal compact slot strip (strictly outside canvas)
        if (mobileSlotStripEl) {
          mobileSlotStripEl.replaceChildren();
          const mobileOrder = ['head', 'body', 'hands', 'legs', 'feet', 'main', 'off', ...ACCESSORY_SLOTS];
          for (const key of mobileOrder) {
            const eq = wardrobeState.slots[key];
            const lock = lockedMap[key];
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'mobile-slot-btn';
            btn.dataset.slot = key;
            btn.setAttribute('aria-pressed', String(wardrobeState.activeSlot === key));
            if (lock && !lock.softOverride) {
              btn.dataset.locked = 'true';
              btn.title = lock.reason;
            }
            if (eq?.item?.icon) {
              const img = document.createElement('img');
              img.src = iconUrl(eq.item.icon, root);
              img.alt = '';
              img.loading = 'lazy';
              btn.append(img);
            }
            const lbl = document.createElement('span');
            const isPageItem = eq?.item?.id && eq.item.id === pageItemId;
            lbl.textContent = `${isPageItem ? '★' : ''}${SLOT_SHORT_LABELS[key]}`;
            btn.append(lbl);
            if (eq?.stainIds?.some(Boolean)) {
              const dots = document.createElement('span');
              dots.className = 'mobile-slot-dots';
              for (const sid of eq.stainIds) {
                if (!sid || !stains[String(sid)]?.color) continue;
                const d = document.createElement('span');
                d.className = 'wd-slot-dot';
                d.style.background = stains[String(sid)].color;
                dots.append(d);
              }
              if (dots.childElementCount) btn.append(dots);
            }
            btn.onclick = () => {
              wardrobeState = {...wardrobeState, activeSlot: key};
              activeInspectorTab = 'wardrobe';
              syncWardrobeToSceneState();
              renderInspector();
            };
            mobileSlotStripEl.append(btn);
          }
        }

        // 2. Desktop / Panel Wardrobe Pane
        inspWardrobePane.replaceChildren();

        // Section A: Set bar & 4x2 equipment slot grid
        const gridSec = document.createElement('section');
        gridSec.className = 'sec';
        if (setTitle) {
          const headRow = document.createElement('div');
          headRow.className = 'wd-head-row';
          const st = document.createElement('span');
          st.className = 'wd-set-title';
          st.textContent = setTitle;
          st.title = setTitle;
          headRow.append(st);
          gridSec.append(headRow);
        }

        const actBar = document.createElement('div');
        actBar.className = 'wd-actions';
        const hasSet = Boolean(setMembers?.length >= 2 || (spec.previewHints?.setCount ?? 0) >= 2);
        if (hasSet) {
          const wearSetBtn = document.createElement('button');
          wearSetBtn.type = 'button';
          wearSetBtn.className = 'wd-btn primary';
          wearSetBtn.dataset.wardrobeAction = 'wear-set';
          wearSetBtn.textContent = setMembers?.length ? `整套穿上 (${setMembers.length})` : '整套穿上';
          wearSetBtn.onclick = () => enterFullSetMode();
          actBar.append(wearSetBtn);
        }

        const onlyCurBtn = document.createElement('button');
        onlyCurBtn.type = 'button';
        onlyCurBtn.className = 'wd-btn';
        onlyCurBtn.dataset.wardrobeAction = 'only-current';
        onlyCurBtn.textContent = '仅当前件';
        onlyCurBtn.onclick = () => {
          const keep = rootWardrobeData?.current ?? normalizeSpecToWearable(spec, pageTitle);
          modeChoice = 'tryon';
          applyWardrobeUpdate(clearWardrobe(wardrobeState, keep).state, {
            weaponChanged: keep?.preview?.kind === 'weapon',
            immediate: true,
          });
        };

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'wd-btn';
        clearBtn.dataset.wardrobeAction = 'clear';
        clearBtn.textContent = '清空';
        clearBtn.onclick = () => {
          modeChoice = 'tryon';
          applyWardrobeUpdate(clearWardrobe(wardrobeState, null).state, {immediate: true});
        };
        actBar.append(onlyCurBtn, clearBtn);
        gridSec.append(actBar);

        const makeSlotTile = key => {
          const eq = wardrobeState.slots[key];
          const lock = lockedMap[key];
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'wd-slot';
          btn.dataset.slot = key;
          btn.setAttribute('aria-pressed', String(wardrobeState.activeSlot === key));
          btn.setAttribute('aria-label', `${SLOT_LABELS[key]}${eq?.item ? `：${eq.item.name}` : '（空）'}`);
          if (lock && !lock.softOverride) {
            btn.dataset.locked = 'true';
            btn.title = lock.reason;
          } else if (lock?.softOverride) {
            btn.title = lock.reason;
          } else if (eq?.item) {
            btn.title = `${SLOT_LABELS[key]}：${eq.item.name}`;
          }

          if (lock && !lock.softOverride) {
            const lk = document.createElement('span');
            lk.className = 'wd-slot-lock';
            lk.setAttribute('aria-hidden', 'true');
            lk.textContent = '🔒';
            btn.append(lk);
          }
          if (eq?.item?.id && eq.item.id === pageItemId) {
            const star = document.createElement('span');
            star.className = 'wd-slot-star';
            star.setAttribute('aria-hidden', 'true');
            star.textContent = '★';
            btn.append(star);
          }

          if (eq?.item?.icon) {
            const img = document.createElement('img');
            img.className = 'wd-slot-icon';
            img.src = iconUrl(eq.item.icon, root);
            img.alt = '';
            img.loading = 'lazy';
            btn.append(img);
          } else {
            const empty = document.createElement('span');
            empty.className = 'wd-slot-empty';
            empty.textContent = eq?.item ? '✓' : '—';
            btn.append(empty);
          }

          const lbl = document.createElement('span');
          lbl.className = 'wd-slot-lbl';
          lbl.textContent = SLOT_SHORT_LABELS[key];
          btn.append(lbl);

          if (eq?.stainIds?.some(Boolean)) {
            const dots = document.createElement('span');
            dots.className = 'wd-slot-dots';
            for (const sid of eq.stainIds) {
              if (!sid || !stains[String(sid)]?.color) continue;
              const d = document.createElement('span');
              d.className = 'wd-slot-dot';
              d.style.background = stains[String(sid)].color;
              dots.append(d);
            }
            if (dots.childElementCount) btn.append(dots);
          }

          btn.onclick = () => {
            wardrobeState = {...wardrobeState, activeSlot: key};
            syncWardrobeToSceneState();
            renderInspector();
            if (eq?.item?.id && !wardrobeResolvedCache.has(eq.item.id)) {
              fetchWardrobeData(eq.item.id).then(d => {
                if (d && !signal.aborted) renderInspector();
              });
            }
          };
          return btn;
        };

        const gridEl = document.createElement('div');
        gridEl.className = 'wd-grid';
        for (const key of PRIMARY_GRID_ROW1) gridEl.append(makeSlotTile(key));
        for (const key of PRIMARY_GRID_ROW2) gridEl.append(makeSlotTile(key));

        const accCount = ACCESSORY_SLOTS.filter(k => Boolean(wardrobeState.slots[k])).length;
        const accBtn = document.createElement('button');
        accBtn.type = 'button';
        accBtn.className = 'wd-slot';
        accBtn.dataset.wardrobeAction = 'toggle-acc';
        accBtn.setAttribute('aria-expanded', String(accessoriesExpanded));
        accBtn.setAttribute('aria-pressed', String(accessoriesExpanded || ACCESSORY_SLOTS.includes(wardrobeState.activeSlot)));
        accBtn.innerHTML = `<span class="wd-slot-empty">${accCount > 0 ? `(${accCount})` : '＋'}</span><span class="wd-slot-lbl">饰${accessoriesExpanded ? '▴' : '▾'}</span>`;
        accBtn.onclick = () => {
          accessoriesExpanded = !accessoriesExpanded;
          renderInspector();
        };
        gridEl.append(accBtn);
        gridSec.append(gridEl);

        if (accessoriesExpanded || ACCESSORY_SLOTS.includes(wardrobeState.activeSlot)) {
          const accRow = document.createElement('div');
          accRow.className = 'wd-acc-row';
          for (const key of ACCESSORY_SLOTS) accRow.append(makeSlotTile(key));
          gridSec.append(accRow);
        }
        inspWardrobePane.append(gridSec);

        // Section B: Active slot details, candidates (same-model / set / weaponSeries)
        const activeKey = wardrobeState.activeSlot;
        const activeEq = wardrobeState.slots[activeKey] ?? null;
        const activeLock = lockedMap[activeKey] ?? null;
        const activeItem = activeEq?.item ?? null;

        if (activeItem?.id && !wardrobeResolvedCache.has(activeItem.id)) {
          fetchWardrobeData(activeItem.id).then(d => {
            if (d && !signal.aborted) renderInspector();
          });
        }
        const activeData = activeItem?.id ? (wardrobeResolvedCache.get(activeItem.id) ?? null) : null;

        const detailSec = document.createElement('section');
        detailSec.className = 'sec';
        const activeHead = document.createElement('div');
        activeHead.className = 'wd-active-head';
        const metaWrap = document.createElement('div');
        metaWrap.className = 'wd-active-meta';
        const slotTag = document.createElement('span');
        slotTag.className = 'wd-active-slot-tag';
        slotTag.textContent = SLOT_LABELS[activeKey] ?? activeKey;
        metaWrap.append(slotTag);

        const activeBtns = document.createElement('div');
        activeBtns.className = 'wd-active-btns';
        if (activeItem) {
          if (activeKey === 'head' && !visor.hidden) {
            const vQuick = document.createElement('button');
            vQuick.type = 'button';
            vQuick.className = 'wd-mini-btn';
            vQuick.textContent = state.visorEnabled ? '面罩:开' : '面罩:关';
            vQuick.title = '切换头盔机关 (/visor)';
            vQuick.onclick = () => visor.click();
            activeBtns.append(vQuick);
          }
          const unequipBtn = document.createElement('button');
          unequipBtn.type = 'button';
          unequipBtn.className = 'wd-mini-btn';
          unequipBtn.dataset.wardrobeAction = 'unequip-slot';
          unequipBtn.textContent = '卸下';
          unequipBtn.onclick = () => {
            modeChoice = 'tryon';
            const res = unequipWardrobeSlot(wardrobeState, activeKey);
            applyWardrobeUpdate(res.state, {
              weaponChanged: activeKey === 'main' || activeKey === 'off',
              immediate: true,
            });
          };
          activeBtns.append(unequipBtn);

          if (activeItem.id > 0) {
            const link = document.createElement('a');
            link.className = 'wd-mini-link';
            link.href = new URL(`items/${activeItem.id}.html`, root).href;
            link.target = '_blank';
            link.rel = 'noopener noreferrer';
            link.textContent = '查看物品页 ↗';
            activeBtns.append(link);
          }
        }
        activeHead.append(metaWrap, activeBtns);
        detailSec.append(activeHead);

        const nameEl = document.createElement('p');
        nameEl.className = 'wd-active-name';
        nameEl.textContent = activeItem ? activeItem.name : '当前槽位未装备';
        detailSec.append(nameEl);

        if (activeLock) {
          const lockNote = document.createElement('p');
          lockNote.className = 'wd-lock-note';
          lockNote.textContent = activeLock.reason;
          detailSec.append(lockNote);
        }

        // Quick restore from set if this slot has a set member that's not currently worn
        const setSlotMember = setMembers?.find(m => {
          const k = slotKeyForItem(m);
          return k === activeKey || (k === 'rir' && activeKey === 'ril');
        }) ?? null;
        if (setSlotMember && setSlotMember.id !== activeItem?.id) {
          const restoreBtn = document.createElement('button');
          restoreBtn.type = 'button';
          restoreBtn.className = 'wd-btn';
          restoreBtn.textContent = `穿回套装件：${setSlotMember.name}`;
          restoreBtn.onclick = () => {
            const targetSlot = (activeKey === 'rir' || activeKey === 'ril') ? activeKey : undefined;
            const res = equipWardrobeItem(wardrobeState, setSlotMember, {preserveStain: false, targetSlot});
            applyWardrobeUpdate(res.state, {
              notices: res.notices,
              weaponChanged: activeKey === 'main' || activeKey === 'off',
            });
          };
          detailSec.append(restoreBtn);
        }

        const renderCandidateList = (headingText, list, listKey, {isWeaponSeries = false} = {}) => {
          if (!list.length) return;
          const wrap = document.createElement('div');
          wrap.className = 'field';
          const lbl = document.createElement('span');
          lbl.className = 'field-label';
          lbl.textContent = headingText;
          wrap.append(lbl);

          const expanded = expandedCandSlots.has(listKey);
          const visible = expanded ? list : list.slice(0, 10);
          const listEl = document.createElement('div');
          listEl.className = 'wd-cand-list';

          for (const cand of visible) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'wd-cand';
            btn.dataset.candId = String(cand.id);
            const candSlot = slotKeyForItem(cand);
            const isEquipped = activeItem?.id === cand.id
              || (candSlot !== 'rir' && wardrobeState.slots[candSlot]?.item?.id === cand.id)
              || (candSlot === 'rir'
                && ((activeKey === 'rir' || activeKey === 'ril')
                  ? wardrobeState.slots[activeKey]?.item?.id === cand.id
                  : wardrobeState.slots.rir?.item?.id === cand.id));
            btn.setAttribute('aria-pressed', String(isEquipped));
            if (cand.icon) {
              const img = document.createElement('img');
              img.src = iconUrl(cand.icon, root);
              img.alt = '';
              img.loading = 'lazy';
              btn.append(img);
            }
            const nm = document.createElement('span');
            nm.className = 'wd-cand-name';
            nm.textContent = `${cand.id === pageItemId ? '★ ' : ''}${cand.name}`;
            nm.title = `${cand.name} (#${cand.id}${cand.patch ? ` · ${cand.patch}` : ''})`;
            btn.append(nm);
            if (cand.dyeCount >= 2) {
              const b = document.createElement('span');
              b.className = 'wd-badge dual';
              b.textContent = '可双染';
              btn.append(b);
            } else if (cand.dyeCount === 1) {
              const b = document.createElement('span');
              b.className = 'wd-badge';
              b.textContent = '可染';
              btn.append(b);
            }
            btn.onclick = () => {
              const candSlot = slotKeyForItem(cand);
              const targetSlot = (candSlot === 'rir' && (activeKey === 'rir' || activeKey === 'ril'))
                ? activeKey
                : (candSlot === 'rir' ? resolveRingTargetSlot(wardrobeState) : undefined);
              const effectiveSlot = targetSlot ?? candSlot;
              const isWeapon = cand.preview?.kind === 'weapon';
              const res = equipWardrobeItem(wardrobeState, cand, {
                preserveStain: !isWeaponSeries && effectiveSlot === activeKey,
                targetSlot,
              });
              applyWardrobeUpdate(res.state, {
                notices: res.notices,
                weaponChanged: isWeapon,
              });
            };
            listEl.append(btn);
          }
          wrap.append(listEl);

          if (list.length > 10) {
            const moreBtn = document.createElement('button');
            moreBtn.type = 'button';
            moreBtn.className = 'wd-mini-btn';
            moreBtn.textContent = expanded ? '收起列表' : `展开全部 (${list.length} 件)`;
            moreBtn.onclick = () => {
              if (expanded) expandedCandSlots.delete(listKey);
              else expandedCandSlots.add(listKey);
              renderInspector();
            };
            wrap.append(moreBtn);
          }
          detailSec.append(wrap);
        };

        // Weapon series candidates (when active slot is main/off or weapon page)
        const weaponSeries = activeData?.weaponSeries
          ?? ((activeKey === 'main' || activeKey === 'off') ? rootWardrobeData?.weaponSeries : null);
        if (weaponSeries?.members?.length >= 2) {
          renderCandidateList(
            `${weaponSeries.title} (${weaponSeries.members.length})`,
            weaponSeries.members,
            `ws:${weaponSeries.title}`,
            {isWeaponSeries: true},
          );
        }

        // Same-model exact + color variants for the active slot
        if (activeData?.sameModel && activeData.sameModel.totalCount > 0) {
          const allSame = [
            ...(activeItem ? [activeItem] : []),
            ...activeData.sameModel.exact,
            ...activeData.sameModel.variants,
          ];
          const truncNote = activeData.sameModel.totalCount > (activeData.sameModel.exact.length + activeData.sameModel.variants.length)
            ? `（显示前 ${activeData.sameModel.exact.length + activeData.sameModel.variants.length} / 共 ${activeData.sameModel.totalCount} 件）`
            : ` (${activeData.sameModel.totalCount + (activeItem ? 1 : 0)})`;
          renderCandidateList(`同模 / 换色${truncNote}`, allSame, `sm:${activeItem?.id ?? activeKey}`);
        }
        inspWardrobePane.append(detailSec);

        // Section C: Per-slot independent dual dye picker + Apply-to-All + Copy Recipe
        const hasAnyEquipped = Object.keys(wardrobeState.slots).length > 0;
        const dyeChannels = activeItem && Object.keys(stains).length > 0
          ? Math.min(2, Number(activeItem.dyeCount ?? 0))
          : 0;

        const dyeTools = document.createElement('div');
        dyeTools.className = 'wd-dye-tools';
        if (dyeChannels > 0) {
          const applyAllBtn = document.createElement('button');
          applyAllBtn.type = 'button';
          applyAllBtn.className = 'wd-mini-btn';
          applyAllBtn.dataset.wardrobeAction = 'dye-all';
          applyAllBtn.textContent = '应用到全身';
          applyAllBtn.title = '将本槽染剂同步到所有带对应染色槽的已穿戴装备';
          applyAllBtn.onclick = () => {
            const res = applyDyeToAllSlots(wardrobeState, activeEq.stainIds ?? [0, 0]);
            const dyedSlots = Object.entries(res.state.slots ?? {})
              .filter(([, eq]) => Number(eq?.item?.dyeCount ?? 0) > 0)
              .map(([k]) => k);
            applyWardrobeUpdate(res.state, {
              notices: res.updatedCount > 0 ? [`已同步染剂到 ${res.updatedCount} 件装备`] : [],
              stainOnlySlots: dyedSlots,
            });
          };
          dyeTools.append(applyAllBtn);
        }
        if (hasAnyEquipped) {
          const copyRecipeBtn = document.createElement('button');
          copyRecipeBtn.type = 'button';
          copyRecipeBtn.className = 'wd-mini-btn';
          copyRecipeBtn.dataset.wardrobeAction = 'copy-recipe';
          copyRecipeBtn.textContent = '复制配方';
          copyRecipeBtn.title = '复制当前全套穿搭与染剂配方文本';
          copyRecipeBtn.onclick = () => {
            const text = formatDyeRecipeText(wardrobeState, stains, {title: setTitle || pageTitle});
            copyText(text, copyRecipeBtn, '已复制 ✓');
          };
          dyeTools.append(copyRecipeBtn);
        }

        if (dyeChannels > 0) {
          const dyeSec = buildDyePicker({
            title: '本槽染色',
            channels: dyeChannels,
            stainIds: activeEq.stainIds ?? [0, 0],
            extraTools: dyeTools,
            onChange: (ch, stainId) => {
              const res = setSlotStain(wardrobeState, activeKey, ch, stainId);
              applyWardrobeUpdate(res.state, {stainOnlySlots: [activeKey]});
            },
          });
          inspWardrobePane.append(dyeSec);
        } else if (activeItem) {
          const noDyeSec = document.createElement('section');
          noDyeSec.className = 'sec';
          const bar = document.createElement('div');
          bar.className = 'wd-dye-bar';
          const h4 = document.createElement('h4');
          h4.className = 'sec-title';
          h4.textContent = '本槽染色';
          bar.append(h4, dyeTools);
          const help = document.createElement('p');
          help.className = 'field-help';
          const hasDualPeer = [...(activeData?.sameModel?.exact ?? []), ...(activeData?.sameModel?.variants ?? [])]
            .some(p => p.dyeCount >= 2);
          help.textContent = hasDualPeer
            ? '当前装备不可染色，但上方同模列表中有「可双染」版本可直接切换。'
            : '当前装备不支持染色。';
          noDyeSec.append(bar, help);
          inspWardrobePane.append(noDyeSec);
        }
      }

      inspectorToggle.onclick = () => {
        const currentlyOpen = !inspectorEl.hidden;
        userToggledInspector = !currentlyOpen;
        syncInspectorVisibility();
      };

      vp.addEventListener('scenechange', ({detail}) => {
        lastSceneControls = detail;
        debugCtx.sceneControls = detail;
        const activeScene = debugCtx.pendingScene ?? debugCtx.scene;
        if (activeScene) {
          debugCtx.scene = activeScene;
          const snapKey = JSON.stringify([activeScene, detail?.selected ?? null]);
          if (tracker.hasPendingReads() || !debugCtx.fileSnapshot || debugCtx.lastSnapshotKey !== snapKey) {
            debugCtx.fileSnapshot = tracker.snapshotScene(activeScene, detail?.selected ?? activeScene.initial, {
              spec,
              state,
              actors,
            });
            debugCtx.lastSnapshotKey = snapKey;
            dbgCountEl.textContent = String(debugCtx.fileSnapshot.loaded.length);
          }
        }
        setLoading(null);
        transport.hidden = !detail.timeline && !detail.playback && !detail.resident;
        renderInspector();
        renderPoseHud();
        scheduleWebGpuHealthCheck();
        if (debugOpen) refreshDebugViews();
      }, {signal});

      async function commitScene({applyPreset = false} = {}) {
        activeReq?.abort();
        poseReq?.abort();
        poseMenuOpen = false;
        activeReq = new AbortController();
        const sig = AbortSignal.any([signal, activeReq.signal]);
        showNotice('');
        setLoading('prepare');

        try {
          const tCommit0 = performance.now();
          let effectiveSpec = spec;
          if (state.mode === 'standalone' && canWardrobe && wardrobeState) {
            const activeEq = wardrobeState.slots[wardrobeState.activeSlot];
            if (spec.kind === 'outfit' && activeEq?.item?.preview) {
              effectiveSpec = activeEq.item.preview;
              state.stainIds = [...(activeEq.stainIds ?? [0, 0])];
            }
          }
          const {scene, recommendedPreset, fullCamera: sceneCamera, notice, poseContext} = await buildPreviewScene(effectiveSpec, state, {
            actors, mountMeta, actionMeta, source, sdk, signal: sig,
          });
          const tBuild = performance.now();
          debugCtx.timings.sceneBuildMs = tBuild - tCommit0;
          console.log(`[icexiv-preview] buildPreviewScene (${effectiveSpec.kind}/${state.mode}): ${(tBuild - tCommit0).toFixed(1)}ms`);
          sig.throwIfAborted();
          debugCtx.pendingScene = scene;
          debugCtx.error = null;
          if (!hasRenderedOnce) setLoading('engine');
          const controls = await vp.loadScene(scene, {source, signal: sig});
          sig.throwIfAborted();
          const result = await preferWearerTransport(vp, controls);
          sig.throwIfAborted();
          const tLoaded = performance.now();
          debugCtx.pendingScene = null;
          debugCtx.scene = scene;
          debugCtx.sceneControls = result;
          currentPoseCtx = poseContext ?? null;
          if (currentPoseCtx?.activePoseId) state.poseId = currentPoseCtx.activePoseId;
          debugCtx.timings.sceneLoadMs = tLoaded - tBuild;
          debugCtx.timings.commitTotalMs = tLoaded - tCommit0;
          fullCamera = sceneCamera;
          if (applyPreset && recommendedPreset) {
            currentPreset = recommendedPreset;
            syncCameraHud();
            await applyCameraPreset(recommendedPreset);
          }
          hasRenderedOnce = true;
          visorTarget(scene, baseSource, sig).then(entity => {
            if (sig.aborted) return;
            visor.hidden = !entity;
            if (entity) {
              visor.dataset.entity = entity;
              visor.setAttribute('aria-pressed', String(Boolean(state.visorEnabled)));
              openByDefault = true;
            } else {
              delete visor.dataset.entity;
              state.visorEnabled = false;
              visor.setAttribute('aria-pressed', 'false');
            }
            if (canWardrobe && state.mode === 'actor') renderInspector();
            else syncInspectorVisibility();
          });
          syncSpaceSceneUi();
          syncSpaceCameraUi();
          renderPoseHud();
          refreshAvailablePoses(currentPoseCtx, sig);
          setLoading(null);
          if (notice) showNotice(notice, {reportable: false});
          console.log(`[icexiv-preview] commitScene total (${spec.kind}/${state.mode}): ${(performance.now() - tCommit0).toFixed(1)}ms`);
          if (result.warnings?.length) showNotice(result.warnings.join('；'));
          scheduleWebGpuHealthCheck();
          if (debugOpen) refreshDebugViews();
        } catch (err) {
          if (sig.aborted) return;
          debugCtx.pendingScene = null;
          debugCtx.error = err?.message ?? String(err);
          setLoading(null);
          if (!hasRenderedOnce) throw err;
          showNotice(err?.message ?? String(err));
          if (debugOpen) refreshDebugViews();
        }
      }

      async function tryOnExternalItem(itemId) {
        if (!canWardrobe || !wardrobeState) return;
        let targetSpec = null;
        const knownLists = [
          ...(rootWardrobeData?.set?.members ?? []),
          ...(rootWardrobeData?.sameModel?.exact ?? []),
          ...(rootWardrobeData?.sameModel?.variants ?? []),
          ...(rootWardrobeData?.weaponSeries?.members ?? []),
        ];
        targetSpec = knownLists.find(m => m.id === itemId) ?? null;
        if (!targetSpec) {
          const fetched = await fetchWardrobeData(itemId);
          if (signal.aborted) return;
          targetSpec = fetched?.current ?? null;
        }
        if (!targetSpec) {
          showNotice(`未能加载物品 #${itemId} 的试穿数据。`, {reportable: false});
          return;
        }
        const wasStandalone = state.mode !== 'actor';
        const targetSlot = slotKeyForItem(targetSpec) === 'rir'
          ? resolveRingTargetSlot(wardrobeState)
          : undefined;
        const res = equipWardrobeItem(wardrobeState, targetSpec, {preserveStain: false, targetSlot});
        state.mode = 'actor';
        modeChoice = 'tryon';
        activeInspectorTab = 'wardrobe';
        poseMenuOpen = false;
        syncCameraHud();
        if (!wasStandalone && hasRenderedOnce) {
          await applyWardrobeUpdate(res.state, {
            notices: res.notices,
            weaponChanged: targetSpec.preview?.kind === 'weapon',
            immediate: true,
          });
          return;
        }
        wardrobeState = res.state;
        syncWardrobeToSceneState({weaponChanged: targetSpec.preview?.kind === 'weapon'});
        renderModeSeg();
        renderInspector();
        if (res.notices.length) showNotice(res.notices.join('；'), {reportable: false});
        await scheduleCommitScene({applyPreset: wasStandalone, immediate: true});
      }

      activeApi = {tryOnItem: tryOnExternalItem, getIncrementalStats: () => ({...debugCtx.incremental})};

      // Non-blocking prefetch of wardrobe metadata for mode bar & candidates
      if (canWardrobe && pageItemId > 0) {
        fetchWardrobeData(pageItemId).then(data => {
          if (!data || signal.aborted) return;
          rootWardrobeData = data;
          if (wardrobeState && data.current) {
            const key = slotKeyForItem(data.current);
            const candidateKeys = key === 'rir' ? ['rir', 'ril'] : (key ? [key] : []);
            let nextSlots = null;
            for (const ck of candidateKeys) {
              if (wardrobeState.slots[ck]?.item?.id === data.current.id) {
                nextSlots = {...(nextSlots ?? wardrobeState.slots), [ck]: {...wardrobeState.slots[ck], item: data.current}};
              }
            }
            if (nextSlots) {
              wardrobeState = {...wardrobeState, slots: nextSlots};
            }
          }
          renderModeSeg();
          if (state.mode === 'actor') renderInspector();
        });
      }

      syncCameraHud();
      renderInspector();
      if (openOpts.tryOnItemId) {
        await tryOnExternalItem(openOpts.tryOnItemId);
      } else {
        await commitScene({applyPreset: true});
      }
    } catch (err) {
      failInitial(err);
    } finally {
      if (!signal.aborted) button.disabled = false;
    }
  }

  button.onclick = () => { openingPromise = open(); };
  close.tryOnItem = async ({itemId}) => {
    const id = Number(itemId);
    if (!Number.isSafeInteger(id) || id <= 0) return;
    if (activeApi) {
      await activeApi.tryOnItem(id);
      return;
    }
    if (!openingPromise) {
      openingPromise = open({initialMode: 'actor', tryOnItemId: id});
      await openingPromise;
      return;
    }
    await openingPromise;
    await activeApi?.tryOnItem?.(id);
  };
  return close;
}
