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
/** Measure authored native selectors and style properties in the document or the visible screenshot surface. */
import { readFile } from 'node:fs/promises';
import productCssPrefixes from './product-css-prefixes.json' with { type: 'json' };

interface PresentationQueries {
  selectors: string[];
  productCssPrefixes: string[];
}

/** Load the same compiler ledger used to locate each observation in a repair report. */
async function styleInventory(): Promise<Record<string, string[]>> {
  return JSON.parse(
    await readFile(new URL('./host-dependencies.json', import.meta.url), 'utf8'),
  ) as Record<string, string[]>;
}

/** Use every semantic role implemented by a typed SugarCubes theme provider. */
export async function themeRoleNames(): Promise<string[]> {
  const roles = new Set(
    Object.values(await styleInventory())
      .flat()
      .filter((entry) => entry.startsWith('product theme role '))
      .map((entry) => entry.slice('product theme role '.length)),
  );
  if (!roles.size) throw new Error('Missing authored theme roles in the compatibility inventory.');
  return [...roles].sort();
}

/** Read the exact browser queries resolved by the compiler, including selectors with quoted attributes. */
export async function presentationQueries(): Promise<PresentationQueries> {
  const inventory = await styleInventory();
  const owner = 'frontend/comfyui/ui/core/ComfyStyleProperties.ts';
  const nativeProperties = inventory[owner]
    ?.filter((entry) => entry.startsWith('CSS custom property '))
    .map((entry) => entry.slice('CSS custom property '.length));
  if (!nativeProperties?.length)
    throw new Error(`Missing reviewed native CSS properties from ${owner}`);
  const expressions = new Set<string>(nativeProperties);
  for (const entries of Object.values(inventory)) {
    for (const entry of entries) {
      if (
        entry.startsWith('CSS custom property ') ||
        entry.startsWith('product CSS custom property ') ||
        entry.startsWith('product theme role ')
      ) {
        expressions.add(entry.slice(entry.lastIndexOf(' ') + 1));
      } else if (entry.startsWith('host selector or token ')) {
        expressions.add(entry.slice('host selector or token '.length));
      } else if (entry.startsWith('native selector consumer ')) {
        const value = entry.slice('native selector consumer '.length);
        expressions.add(
          value.startsWith('.') || value.startsWith('#') || value.startsWith('[')
            ? value
            : 'ID=' + value,
        );
      } else if (entry.startsWith('DOM probe ')) {
        expressions.add(entry.slice('DOM probe '.length));
      }
    }
  }
  return { selectors: [...expressions].sort(), productCssPrefixes };
}

/** Execute in the browser. Preserve ID lookup semantics when tag names or CSS punctuation overlap. */
export function observePresentation(
  target: Element,
  { selectors, productCssPrefixes }: PresentationQueries,
): Record<string, string[]> {
  const surface = target === document.documentElement ? null : target;
  const style = getComputedStyle(surface ?? document.documentElement);
  const surfaces: Record<string, CSSStyleDeclaration> = {};
  const samples = !surface
    ? ([
        ['node 1', '.lg-node[data-node-id="1"]'],
        ['graph canvas', '#graph-canvas'],
        ['Substitute frame', 'header.sc-substitute-frame'],
      ] as const)
    : surface.matches('.cm-editor')
      ? ([
          ['prompt content', '.cm-content'],
          ['prompt line', '.cm-line'],
          ['prompt chip', '.sp-reorder-chip'],
        ] as const)
      : [];
  for (const [name, selector] of samples) {
    const element = (surface ?? document).querySelector(selector);
    if (element) surfaces[name] = getComputedStyle(element);
  }
  const propertyValue = (computed: CSSStyleDeclaration, name: string) => {
    const value = computed
      .getPropertyValue(name)
      .trim()
      .replace(
        /(url\(\s*["']?)(https?:\/\/[^/\s)"']+)\//gi,
        (value: string, prefix: string, origin: string) =>
          origin === location.origin ? prefix + '/' : value,
      );
    if (name === '--sc-output-graph-layer-clip' && value) {
      // Chrome and open panels change the graph height. Only equivalent clips
      // compare equal. Preserve the literal CSS for malformed or misplaced edges.
      const match = /^inset\(0px 0px calc\(100% - (\d+(?:\.\d+)?)px\) 0px\)$/u.exec(value);
      const graph = document.getElementById('graph-canvas-container')?.getBoundingClientRect();
      if (match && graph && graph.height > 0 && Math.abs(Number(match[1]) - graph.height) < 1)
        return 'inset to graph bottom';
    }
    return value;
  };
  const boundarySelector =
    '.lg-node[data-sugarcube-node="true"] [data-sugarcube-boundary-direction][data-sugarcube-boundary-index]';
  const boundaryPositions = [
    ...(surface ?? document).querySelectorAll<HTMLElement>(boundarySelector),
  ]
    .map((slot) => {
      const node = slot.closest('[data-node-id]')?.getAttribute('data-node-id');
      const direction = slot.dataset.sugarcubeBoundaryDirection;
      const index = slot.dataset.sugarcubeBoundaryIndex;
      const resolved = propertyValue(getComputedStyle(slot), '--sugarcube-boundary-position');
      return resolved ? `node ${node ?? '?'} ${direction} ${index}: ${resolved}` : '';
    })
    .filter(Boolean)
    .sort();
  const result: Record<string, string[]> = {};
  const queries = new Set(selectors);
  if (surface) {
    // Theme providers also generate named properties from semantic roles at runtime.
    for (const sample of [style, ...Object.values(surfaces)]) {
      for (let index = 0; index < sample.length; index++) {
        const name = sample.item(index);
        if (productCssPrefixes.some((prefix) => name.startsWith(prefix))) queries.add(name);
      }
    }
  }
  for (const selector of queries) {
    if (selector.startsWith('--')) {
      const value = propertyValue(style, selector);
      const values = value ? [value] : [];
      for (const [name, style] of Object.entries(surfaces)) {
        // Nodes and frame chrome inherit the canvas clip when mounted inside the graph.
        if (selector === '--sc-output-graph-layer-clip' && name !== 'graph canvas') continue;
        const resolved = propertyValue(style, selector);
        if (resolved) values.push(name + ': ' + resolved);
      }
      if (selector === '--sugarcube-boundary-position') values.push(...boundaryPositions);
      if (values.length) result[selector] = values;
    } else {
      try {
        let elements: Element[];
        if (selector.startsWith('ID=')) {
          const found = document.getElementById(selector.slice(3));
          elements = found && (!surface || surface.contains(found)) ? [found] : [];
        } else {
          elements = [...(surface ?? document).querySelectorAll(selector)];
          if (surface?.matches(selector)) elements.push(surface);
        }
        if (elements.length)
          result[selector] = [
            ...new Set(
              elements.map(
                (el) =>
                  el.localName +
                  (el.hasAttribute('role') ? '[role=' + el.getAttribute('role') + ']' : ''),
              ),
            ),
          ].sort();
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'SyntaxError') throw error;
      }
    }
  }
  return result;
}
