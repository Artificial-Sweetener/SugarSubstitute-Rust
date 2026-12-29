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
/** Style relation chrome with Comfy tokens and explicit embedded Substitute presentation. */
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import {
  COMFY_NODE_HEADER_CLASS,
  COMFY_CARD_FIELDS,
  COMFY_NODE_TITLE,
} from '../../core/ComfyNodeCardLandmarks.js';
import { COMFY_ACTION_BAR } from '../../core/ComfyToolbarLandmarks.js';
import { CAPTIONED_FIELD } from '../../surface/appearance/NativeFieldCaptions.js';
import {
  fieldLayoutForms,
  VALUE_BESIDE_CAPTION,
} from '../../surface/appearance/NativeFieldLayoutStyles.js';
import { ensureOwnedControlAppearanceStyles } from '../../surface/appearance/OwnedControlAppearanceStyles.js';
import { globalOverrideCardCss } from './GlobalOverrideCardStyles.js';

/** A field caption beside its value, or a label drawn inside the field's own frame. */
const fieldLabel = `:is(${COMFY_CARD_FIELDS.label}, ${COMFY_CARD_FIELDS.inlineLabel})`;
/** A caption outside the field's frame; an inline label carries the same test identity. */
const outsideCaption = `${COMFY_CARD_FIELDS.label}:not(${COMFY_CARD_FIELDS.inlineLabel})`;
/**
 * The value beside a field's label within the given scope: the value beside an outside caption, or,
 * inside a frame that holds its label, the number value or the cell that ends a choice field.
 * Each form keeps its own selector, so neither changes the other's specificity; inner selects
 * within the value.
 */
function fieldValue(scope: string, inner = ''): string {
  return `${scope} ${VALUE_BESIDE_CAPTION}${inner}, ${scope} * > ${COMFY_CARD_FIELDS.inlineLabel} ~ :is(${COMFY_CARD_FIELDS.inlineValue}, div:last-child)${inner}`;
}
/**
 * A toolbar field where a theme draws its own caption beside a value whose host frames its label.
 * The toolbar lays that caption out as it does a host caption, ahead of the card's caption grid.
 */
function captionedToolbarField(inner = ''): string {
  return fieldLayoutForms('.sc-overrides-fields > .sc-override-control', CAPTIONED_FIELD)
    .map((layout) => `.sc-overrides-toolbar:not([data-presentation="plugin"]) ${layout}${inner}`)
    .join(', ');
}

/** Install relation geometry while shared native control foregrounds retain one owner. */
export function ensureRelationStyles(document: Document): void {
  ensureOwnedControlAppearanceStyles(document);
  if (document.getElementById('sc-relation-styles')) return;
  const style = document.createElement('style');
  style.id = 'sc-relation-styles';
  style.textContent = `
  .sc-overrides-toolbar { position:fixed; z-index:1200; display:flex; flex:none; align-self:flex-start; align-items:center; gap:0; min-height:43px; width:max-content; max-width:calc(100% - 8px); box-sizing:border-box; margin:0; padding:4px; border:1px solid var(${comfyStyleProperty.interfaceStroke}); border-radius:var(${comfyStyleProperty.radiusLg}); background:var(${comfyStyleProperty.menuBackground}); color:var(${comfyStyleProperty.foregroundColor}); font:inherit; font-size:var(${comfyStyleProperty.textXs}); pointer-events:auto; min-width:0; transition:left 200ms cubic-bezier(.1,.9,.2,1),top 200ms cubic-bezier(.1,.9,.2,1); }
  .sc-overrides-toolbar[hidden] { display:none; }
  .sc-overrides-dock-slot { display:flex; flex:none; align-items:center; min-width:0; }
  ${COMFY_ACTION_BAR} > [data-sc-empty-run-content] { display:none!important; }
  .sc-overrides-toolbar[data-placement="docked"] { position:relative; align-self:center; min-height:32px; margin:0; padding:0; border:0; background:transparent; transition:none; line-height:normal; }
  .sc-overrides-toolbar[data-placement="docked"] > .sc-overrides-disclosure { order:-1; margin-right:4px; }
  .sc-overrides-toolbar[data-placement="docked"][data-collapsed="true"] > .sc-overrides-menu { margin-right:0; }
  .sc-overrides-dock-target { display:flex; flex:none; align-self:stretch; align-items:center; justify-content:center; box-sizing:border-box; margin:6px 0; border:2px dashed var(${comfyStyleProperty.primaryBackground}); border-radius:var(${comfyStyleProperty.radiusMd}); color:var(${comfyStyleProperty.foregroundColor}); opacity:.8; pointer-events:none; }
  .sc-overrides-dock-target[data-sc-override-drop-target] { border-width:3px; opacity:1; box-shadow:0 0 20px color-mix(in srgb,var(${comfyStyleProperty.primaryBackground}) 50%,transparent); }
  .sc-overrides-grip, .sc-overrides-menu { margin-right:4px; }
  .sc-overrides-fields { display:flex; align-items:center; gap:4px; flex:0 1 auto; min-width:0; margin-right:4px; overflow-x:auto; }
  .sc-overrides-fields[hidden] { display:none; }
  .sc-overrides-toolbar[data-sc-override-moving] { overflow:clip; }
  /* The row measures its new flex widths immediately, even under the host's reduced-motion duration. */
  .sc-overrides-fields > .sc-override-control { transition-property:none; }
  .sc-overrides-fields[data-sc-override-overflow] > .sc-override-control { flex-shrink:0; }
  .sc-overrides-toolbar[data-sc-override-moving] .sc-overrides-fields { overflow:clip; }
  .sc-overrides-toolbar[data-collapsed="true"] .sc-overrides-menu > :last-child { display:none; }
  .sc-overrides-toolbar[data-collapsed="true"] .sc-overrides-fields { margin-right:0; }
  .sc-overrides-toolbar[data-sc-override-dragging] { transition:none; pointer-events:none; user-select:none; z-index:1400; }
  .sc-overrides-toolbar[data-sc-override-dragging] .sc-overrides-grip { cursor:grabbing; }
  .sc-overrides-grip, .sc-overrides-disclosure { flex:none; display:flex; align-items:center; justify-content:center; width:24px; height:32px; padding:4px; border:0; border-radius:var(${comfyStyleProperty.radiusMd}); color:var(${comfyStyleProperty.foregroundColor}); background:transparent; cursor:pointer; }
  .sc-overrides-grip { width:12px; padding:0; margin-right:8px; border-radius:0; font:inherit; font-family:var(--sc-native-grip-font-family,var(${comfyStyleProperty.fontInter})); cursor:grab; touch-action:none; }
  .sc-overrides-toolbar[data-collapsed="true"] > .sc-overrides-grip { display:none; }
  .sc-overrides-disclosure > span { width:16px; height:16px; }
  .sc-overrides-disclosure:hover { background:var(${comfyStyleProperty.inputBackground}); }
  .sc-overrides-grip:focus-visible, .sc-overrides-disclosure:focus-visible { outline:2px solid var(${comfyStyleProperty.componentNodeWidgetBackgroundHighlighted}); outline-offset:-2px; }
  @media (prefers-reduced-motion:reduce) { .sc-overrides-toolbar { transition:none; } }
  .sc-override-control { --sc-override-width:180px; flex:0 1 auto; min-width:calc(var(--sc-override-label-width,0px) + 64px); }
  .sc-override-control[data-semantic="seed"] { --sc-override-width:192px; }
  .sc-override-control[data-semantic="steps"], .sc-override-control[data-semantic="cfg"] { --sc-override-width:80px; }
  .sc-override-control > div { display:block; width:auto; }
  .sc-override-control :has(> ${fieldLabel}) { display:flex; align-items:center; gap:4px; width:auto; }
  .sc-override-control ${fieldLabel} { flex:none; width:auto; padding:0 4px; white-space:nowrap; }
  ${fieldValue('.sc-override-control')} { flex:0 1 var(--sc-override-width); width:var(--sc-override-width); max-width:var(--sc-override-width); min-width:60px; }
  ${fieldValue('.sc-override-control', ' > :first-child')} { min-width:0; max-width:100%; }
  ${captionedToolbarField()} { display:flex; align-items:center; gap:4px; width:auto; }
  ${captionedToolbarField(' > [data-sc-field-caption]')} { flex:none; width:auto; min-width:0; margin:0; padding:0 4px; }
  ${captionedToolbarField(' > [data-sc-style-value]')} { flex:0 1 var(--sc-override-width); width:var(--sc-override-width); max-width:var(--sc-override-width); min-width:60px; margin:0; }
  [data-sc-choice-locked] { color:var(${comfyStyleProperty.mutedForeground}); opacity:.5; cursor:default; }
  [data-sc-choice-lock] { margin-left:auto; flex-shrink:0; }
  .sc-field-relation.sc-node-link { margin-left:auto; flex:0 1 var(--sc-link-preferred-width,160px); width:var(--sc-link-preferred-width,160px); min-width:60px; max-width:var(--sc-link-preferred-width,160px); height:33px; }
  ${COMFY_NODE_HEADER_CLASS} > :first-child > :first-child:has(${COMFY_NODE_TITLE}):has(~ .sc-node-link) { flex-shrink:0; }
  /* A link is written in the browser's control font, also where the host gives its own to buttons. */
  .sc-field-relation.sc-node-link [role="combobox"] { font-family:revert; }
  .sc-field-relation.sc-node-link.sc-relation-canvas-header { max-width:50%; }
  [data-sc-relation-hidden="true"] { display:none !important; }
  .sc-field-relation { display:flex; align-items:center; min-width:0; flex:1; color:var(${comfyStyleProperty.foregroundColor}); font:inherit; }
  .sc-field-relation[hidden] { display:none !important; }
  /* A choice inside a field stands for that field's value; the field's caption names it. */
  [data-sc-choice-inline] :is(${fieldLabel}, [data-sc-field-caption]) { display:none; }
  [data-sc-choice-inline] :has(> ${outsideCaption}) { display:block; width:100%; min-width:0; }
  [data-sc-choice-inline] :has(> ${COMFY_CARD_FIELDS.inlineLabel}) { width:100%; min-width:0; }
  ${fieldValue('[data-sc-choice-inline]')} { width:100%; max-width:none; min-width:0; flex:1; }
  .sugarcubes-native-widget[data-sc-choice-inline] > [data-sc-style-control] { width:100%; min-width:0; margin:0; grid-column:auto; }
  .sugarcubes-native-widget[data-sc-choice-inline] [data-sc-style-layout] { display:block; width:100%; min-height:0; grid-column:auto; }
  .sc-overrides-menu { flex:none; display:flex; flex-direction:row; align-items:center; justify-content:center; gap:4px; height:32px; width:40px; padding:6px; border:0; border-radius:var(${comfyStyleProperty.radiusMd}); color:var(${comfyStyleProperty.foregroundColor}); background:transparent; cursor:pointer; }
  .sc-overrides-menu:hover, .sc-overrides-menu[aria-expanded="true"] { background:var(${comfyStyleProperty.inputBackground}); }
  .sc-overrides-menu:focus-visible { outline:2px solid var(${comfyStyleProperty.componentNodeWidgetBackgroundHighlighted}); outline-offset:-2px; }
  .sc-overrides-menu > :first-child { width:16px; height:16px; }
  .sc-overrides-menu > :last-child { width:8px; height:8px; }
  .sc-overrides-toolbar[data-presentation="substitute"] > .sc-overrides-menu { flex-direction:column; gap:1px; height:33px; width:24px; padding:2px; }
  .sc-overrides-toolbar[data-presentation="substitute"] > .sc-overrides-menu > :first-child { width:14px; height:14px; }
  [data-sc-link-display] { font-size:0; }
  [data-sc-link-display]::after { content:attr(data-sc-link-display) / ""; font:var(--sc-link-font); display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .sc-relation-canvas-header { position:absolute; top:2px; right:8px; z-index:2; }
  .sc-relation-canvas-header, .sc-relation-canvas-field { pointer-events:auto; }
  .sc-relation-canvas-field { position:absolute; z-index:2; }
  ${globalOverrideCardCss}
  `;
  document.head.append(style);
}
