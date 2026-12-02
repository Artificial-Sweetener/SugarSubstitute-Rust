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
/**
 * In the SugarSubstitute frame, ComfyUI's own menus take the active style's menu look
 * (`MENU_LOOKS`), so they read as one with SugarCubes' menus: the classic graph menu (LiteGraph's
 * `.litecontextmenu`), PrimeVue's context, tiered and plain menus (through their design tokens)
 * and the Reka menus of ComfyUI's own menu components. Their content, icons and behaviour stay
 * ComfyUI's; outside the frame they are left exactly as ComfyUI draws them.
 *
 * ComfyUI's menus sit outside every SugarCubes surface, so they carry their own token scope: the
 * active style's theme tokens for the current palette, the menu look built on them, and
 * PrimeVue's tokens pointed at that look (`comfyMenuThemeCss`), all declared on the menus
 * themselves.
 */
import { comfyControlClass } from '../../core/ComfyControlClasses.js';
import {
  comfyMenuParts,
  comfyRekaMenuParts,
  liteGraphMenuParts,
} from '../../core/ComfyMenuParts.js';
import { hasMenuLook, menuTokenDeclarations } from '../../menus/MenuTokens.js';
import { visualStyleTokens } from '../appearance/ThemeService.js';

const FRAME = ':root[data-sc-substitute-frame]';
const PRIME_MENUS = ['contextmenu', 'tieredmenu', 'menu'] as const;
const REKA_MENU = `${FRAME} ${comfyRekaMenuParts.root}`;
const REKA_ROW = `${REKA_MENU} ${comfyRekaMenuParts.item}`;
const COMFY_MENUS = `:is(${comfyMenuParts.roots},${comfyRekaMenuParts.root},${liteGraphMenuParts.root})`;

/** PrimeVue menu design tokens pointed at the menu look. */
function primeMenuTokens(): string {
  return PRIME_MENUS.map(
    (menu) => `
    --p-${menu}-background:var(--sc-menu-surface);
    --p-${menu}-border-color:var(--sc-menu-stroke);
    --p-${menu}-border-radius:var(--sc-menu-radius);
    --p-${menu}-shadow:var(--sc-menu-shadow);
    --p-${menu}-color:var(--sc-menu-text);
    --p-${menu}-list-padding:var(--sc-menu-padding);
    --p-${menu}-item-padding:var(--sc-menu-row-padding);
    --p-${menu}-item-border-radius:var(--sc-menu-row-radius);
    --p-${menu}-item-color:var(--sc-menu-text);
    --p-${menu}-item-focus-color:var(--sc-menu-text);
    --p-${menu}-item-active-color:var(--sc-menu-text);
    --p-${menu}-item-focus-background:var(--sc-menu-row-hover);
    --p-${menu}-item-active-background:var(--sc-menu-row-pressed);
    --p-${menu}-item-icon-color:var(--sc-menu-text);
    --p-${menu}-item-icon-focus-color:var(--sc-menu-text);
    --p-${menu}-separator-border-color:var(--sc-menu-separator);`,
  ).join('');
}

/**
 * The token scope ComfyUI's menus draw from for one style and palette; nothing for a style
 * without a menu look, which leaves ComfyUI's menus as ComfyUI draws them.
 */
export function comfyMenuThemeCss(style: string, dark: boolean): string {
  if (!hasMenuLook(style)) return '';
  return `${FRAME} ${COMFY_MENUS} { ${visualStyleTokens(style, dark)}${menuTokenDeclarations(style)}${primeMenuTokens()} }`;
}

/** ComfyUI's menus in the frame's menu look, drawn from the scope `comfyMenuThemeCss` declares. */
export const comfyMenuCss = `
  ${FRAME} :is(${comfyMenuParts.roots}) { font:var(--sc-menu-font); }
  ${FRAME} :is(${comfyMenuParts.content}) {
    min-height:var(--sc-menu-row-height); }
  ${FRAME} :is(${comfyMenuParts.items}).${comfyControlClass.disabled} { opacity:1; }
  ${FRAME} :is(${comfyMenuParts.items}).${comfyControlClass.disabled} :is(
    ${comfyMenuParts.content}) {
    color:var(--sc-menu-text-disabled); background:transparent; }
  ${REKA_MENU} { box-sizing:border-box; padding:var(--sc-menu-padding) !important;
    border:1px solid var(--sc-menu-stroke) !important; border-radius:var(--sc-menu-radius) !important;
    background:var(--sc-menu-surface) !important; box-shadow:var(--sc-menu-shadow) !important;
    color:var(--sc-menu-text) !important; font:var(--sc-menu-font) !important; }
  ${REKA_ROW} { min-height:var(--sc-menu-row-height) !important; box-sizing:border-box;
    padding:var(--sc-menu-row-padding) !important; border-radius:var(--sc-menu-row-radius) !important;
    background:transparent !important; color:var(--sc-menu-text) !important; font:inherit !important; }
  ${REKA_ROW}${comfyRekaMenuParts.highlighted}:not(${comfyRekaMenuParts.disabled}) {
    background:var(--sc-menu-row-hover) !important; }
  ${REKA_ROW}:active:not(${comfyRekaMenuParts.disabled}) { background:var(--sc-menu-row-pressed) !important; }
  ${REKA_ROW}${comfyRekaMenuParts.disabled} { color:var(--sc-menu-text-disabled) !important; opacity:1; }
  ${REKA_MENU} ${comfyRekaMenuParts.separator} { background:var(--sc-menu-separator) !important;
    border-color:var(--sc-menu-separator) !important; }
  ${FRAME} ${liteGraphMenuParts.root} { box-sizing:border-box; padding:var(--sc-menu-padding) !important;
    border:1px solid var(--sc-menu-stroke) !important; border-radius:var(--sc-menu-radius) !important;
    background:var(--sc-menu-surface) !important; box-shadow:var(--sc-menu-shadow) !important;
    color:var(--sc-menu-text) !important; font:var(--sc-menu-font) !important; filter:none !important; }
  ${FRAME} ${liteGraphMenuParts.root} ${liteGraphMenuParts.title} { margin:0 0 4px; padding:var(--sc-menu-row-padding);
    background:transparent !important; color:var(--sc-menu-text-disabled) !important; font:inherit; }
  ${FRAME} ${liteGraphMenuParts.root} ${liteGraphMenuParts.entry} { display:flex; align-items:center; min-height:var(--sc-menu-row-height);
    box-sizing:border-box; margin:0; padding:var(--sc-menu-row-padding) !important; border:0 !important;
    border-radius:var(--sc-menu-row-radius); background:transparent !important; color:var(--sc-menu-text) !important; }
  ${FRAME} ${liteGraphMenuParts.root} ${liteGraphMenuParts.entry}:hover:not(${liteGraphMenuParts.disabled}):not(${liteGraphMenuParts.separator}) {
    background:var(--sc-menu-row-hover) !important; }
  ${FRAME} ${liteGraphMenuParts.root} ${liteGraphMenuParts.entry}:active:not(${liteGraphMenuParts.disabled}):not(${liteGraphMenuParts.separator}) {
    background:var(--sc-menu-row-pressed) !important; }
  ${FRAME} ${liteGraphMenuParts.root} ${liteGraphMenuParts.entry}${liteGraphMenuParts.disabled} { color:var(--sc-menu-text-disabled) !important; opacity:1; }
  ${FRAME} ${liteGraphMenuParts.root} ${liteGraphMenuParts.entry}${liteGraphMenuParts.separator} { display:block; min-height:0; height:1px; margin:4px 0;
    padding:0 !important; background:var(--sc-menu-separator) !important; }`;
