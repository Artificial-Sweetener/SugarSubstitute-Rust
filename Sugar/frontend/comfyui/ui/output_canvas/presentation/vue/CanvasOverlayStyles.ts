//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Style reusable canvas controls in the owning overlay document. */
import { comfyStyleProperty } from '../../../core/ComfyStyleProperties.js';
import { segmentedSliderCss } from '../../../core/SegmentedSlider.js';

/** Install one shared static stylesheet per document without creating image or host dependencies. */
export function ensureCanvasOverlayStyles(document: Document): void {
  if (document.getElementById('sugarcubes-output-overlay-styles')) return;
  const style = document.createElement('style');
  style.id = 'sugarcubes-output-overlay-styles';
  style.textContent = `
    .sc-output-overlay-root,.sc-output-overlay { position:absolute; inset:0; pointer-events:none; }
    .sc-output-overlay { color:var(${comfyStyleProperty.foregroundColor},#ddd); font:13px var(${comfyStyleProperty.comfyFontFamily},system-ui,sans-serif); }
    .sc-output-tabstrip,.sc-output-status {
      pointer-events:auto; display:flex; align-items:center; gap:4px;
      border:1px solid var(${comfyStyleProperty.interfaceStroke},#454545); border-radius:8px;
      background:var(--sugarcubes-card-surface,var(${comfyStyleProperty.menuBackground},#202020));
      box-shadow:0 2px 8px #0003; box-sizing:border-box;
    }
    /* Canvas chrome is one solid surface: nothing over the canvas is translucent or blurred. */
    .sc-output-tabstrip { position:absolute; bottom:8px; left:8px;
      max-width:calc(100% - 16px); padding:4px; z-index:2; isolation:isolate; }
    /* A part with nothing to offer takes no room, so the bar's two ends keep the same inset. */
    .sc-output-tabstrip > :empty { display:none; }
    .sc-output-choice[data-stable="true"] .sc-output-segment { min-width:calc(var(--sc-choice-label-chars,6) * 1ch + 26px); }
    .sc-output-selection-picker { display:flex; gap:4px; min-width:0; }
    .sc-output-comparison-exit { flex-shrink:0; }
    .sc-output-tabs.sc-output-tabs-measure { position:absolute; visibility:hidden; pointer-events:none; width:max-content; }
    .sc-output-tabstrip.sc-output-compare-first { max-width:calc(50% - 12px); }
    .sc-output-tabstrip.sc-output-compare-second { left:auto; right:8px; max-width:calc(50% - 12px); }
    .sc-output-status { position:absolute; bottom:60px; left:12px; right:12px; padding:6px;
      flex-wrap:wrap; font-size:12px; z-index:2; }
    .sc-output-overlay button {
      color:inherit; font:inherit; background:var(${comfyStyleProperty.inputBackground},#303030);
      border:1px solid var(${comfyStyleProperty.interfaceStroke},#454545); border-radius:5px; min-height:28px;
      padding:4px 8px; box-sizing:border-box;
    }
    .sc-output-overlay button { cursor:pointer; flex-shrink:0; }
    .sc-output-overlay button:hover:not(:disabled) { background:var(${comfyStyleProperty.secondaryBackgroundHover},#444); }
    .sc-output-overlay button:disabled { opacity:.45; cursor:default; }
    .sc-output-overlay button[aria-pressed="true"],.sc-output-overlay [aria-selected="true"] {
      border-color:var(${comfyStyleProperty.primePrimaryColor},var(${comfyStyleProperty.ring},#df258e));
      box-shadow:inset 0 -2px var(${comfyStyleProperty.primePrimaryColor},var(${comfyStyleProperty.ring},#df258e));
    }
    .sc-output-overlay :focus-visible { outline:2px solid var(${comfyStyleProperty.primePrimaryColor},var(${comfyStyleProperty.ring},#df258e)); outline-offset:2px; }
    .sc-output-status span:empty { display:none; }
    .sc-output-wipe { position:absolute; pointer-events:auto; touch-action:none; z-index:1;
      display:flex; align-items:center; justify-content:center; background:#fff8; outline:none; }
    .sc-output-wipe[data-orientation="vertical"] { top:0; bottom:0; width:4px; transform:translateX(-50%); cursor:ew-resize; }
    .sc-output-wipe[data-orientation="horizontal"] { left:0; right:0; height:4px; transform:translateY(-50%); cursor:ns-resize; }
    .sc-output-wipe span { border-radius:20px; padding:8px; color:#111; background:#eee; box-shadow:0 1px 6px #0008; }
    ${segmentedSliderCss('.sc-output-tabs', '.sc-output-slider-indicator')}
    .sc-output-choice { display:inline-flex; min-width:0; }
    .sc-output-overlay .sc-output-segment { display:block; position:relative; box-shadow:none; cursor:default;
      height:30px; min-height:30px; min-width:34px; max-width:260px; padding:0 12px; font-size:14px; line-height:28px;
      border:1px solid transparent; border-radius:5px; background:transparent;
      overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .sc-output-overlay .sc-output-segment:hover:not(:disabled) { background:color-mix(in srgb,var(${comfyStyleProperty.foregroundColor},#fff) 3.5%,transparent); }
    .sc-output-overlay .sc-output-segment:active:not(:disabled) { background:color-mix(in srgb,var(${comfyStyleProperty.foregroundColor},#fff) 2.5%,transparent); }
    .sc-output-picker-popup { position:fixed; inset:auto; margin:0; padding:7px; box-sizing:border-box; width:max-content;
      pointer-events:auto; overflow:auto; overscroll-behavior:contain; z-index:10;
      color:var(${comfyStyleProperty.foregroundColor},#ddd); font:14px var(${comfyStyleProperty.comfyFontFamily},system-ui,sans-serif);
      border:1px solid var(${comfyStyleProperty.interfaceStroke},#454545); border-radius:8px;
      background:var(--sugarcubes-card-surface,var(${comfyStyleProperty.menuBackground},#202020));
      box-shadow:0 4px 16px #0005; scrollbar-width:thin; display:flex; flex-direction:column; gap:2px; }
    .sc-output-picker-popup[popover]:not(:popover-open) { display:none; }
    .sc-output-picker-popup button { flex:0 0 var(--sc-picker-row,30px); min-height:var(--sc-picker-row,30px); width:100%; color:inherit; font:inherit; border-radius:5px; cursor:default;
      padding:0 14px; text-align:left; border:0; background:transparent; box-shadow:none; font-size:14px;
      overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
    .sc-output-picker-popup button[aria-selected="true"] {
      background:color-mix(in srgb,var(${comfyStyleProperty.foregroundColor},#fff) 12%,transparent); box-shadow:none; text-align:center; }
    .sc-output-picker-text { display:block; overflow:hidden; text-overflow:ellipsis; }
    .sc-output-picker-popup button[aria-selected="true"] { padding:0; }
    .sc-output-picker-popup button[aria-selected="true"] .sc-output-picker-text {
      width:var(--sc-picker-anchor-width); max-width:100%; }
    .sc-output-picker-popup[data-centered="true"] button { text-align:center; }
    .sc-output-picker-popup[data-centered="true"] button .sc-output-picker-text { width:auto; }
    .sc-output-picker-popup button[aria-disabled="true"] { opacity:.45; }
    .sc-output-choice[data-centered="true"] .sc-output-segment { padding:0 8px; text-align:center; text-overflow:clip; }
    .sc-output-picker-popup[data-centered="true"] button { padding:0 8px; overflow:visible; text-overflow:clip; }
    .sc-output-loading { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%);
      pointer-events:none; z-index:2; display:grid; place-items:center; }
    .sc-output-spinner { width:28px; height:28px; box-sizing:border-box; border-radius:50%;
      border:3px solid color-mix(in srgb,var(${comfyStyleProperty.foregroundColor},#ddd) 25%,transparent);
      border-top-color:var(${comfyStyleProperty.primePrimaryColor},var(${comfyStyleProperty.ring},#df258e)); animation:sc-output-spin .9s linear infinite; }
    @keyframes sc-output-spin { to { transform:rotate(360deg); } }
    @media (prefers-reduced-motion:reduce) { .sc-output-spinner { animation:none; } .sc-output-slider-indicator[data-placed] { transition:none; } }

    .sc-output-announcement { position:absolute; width:1px; height:1px; padding:0; margin:-1px;
      overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
  `;
  document.head.append(style);
}
