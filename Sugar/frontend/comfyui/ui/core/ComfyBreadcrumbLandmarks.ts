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
/** The native breadcrumb tree and inspector controls used during subgraph navigation. */
import { comfyTestIdSelector } from './ComfyTestId.js';

/** Selectors for Comfy's subgraph breadcrumb and its per-graph entries. */
export const comfyBreadcrumb = Object.freeze({
  // The class before Comfy 1.57; from 1.57 the root is identified by its test id alone.
  root: ':is(.subgraph-breadcrumb,[data-testid="subgraph-breadcrumb"])',
  label: '.p-breadcrumb-item-label',
  back: '[data-testid="subgraph-breadcrumb-back"]',
  entries: '[data-testid^="subgraph-breadcrumb-item-"]',
  testIdPrefix: '[data-testid^="subgraph-breadcrumb"]',
  editorToggle: '[data-testid="subgraph-editor-toggle"]',
  item(graphId: string): string {
    return comfyTestIdSelector(`subgraph-breadcrumb-item-subgraph-${graphId}`);
  },
  menu(graphId: string): string {
    return comfyTestIdSelector(`subgraph-breadcrumb-menu-subgraph-${graphId}`);
  },
});

/**
 * Find the text of a breadcrumb entry: PrimeVue's label before Comfy 1.57, and from 1.57 the
 * entry button's own text span.
 */
export function findComfyBreadcrumbLabel(entry: Element | null | undefined): HTMLElement | null {
  if (!entry) return null;
  const label = entry.querySelector<HTMLElement>(comfyBreadcrumb.label);
  if (label) return label;
  const span = [...entry.children].find((child) => child.tagName === 'SPAN');
  return span instanceof HTMLElement ? span : null;
}
