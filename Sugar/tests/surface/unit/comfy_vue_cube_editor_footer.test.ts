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
/** Prove the Cube editor footer measures only its own chin in each host form. */
import { expect, test } from '@jest/globals';
import { ComfyVueCubeEditorFooter } from '../../../frontend/comfyui/ui/surface/ComfyVueCubeEditorFooter.js';
import type { CubeNode } from '../../../frontend/comfyui/ui/cube/node/ComfyCubeNodeFactory.js';

const frame = '<div data-testid="node-inner-wrapper"></div>';
const button =
  '<button data-testid="subgraph-enter-button"><span class="truncate">Enter</span></button>';

test.each([
  ['inside a chin wrapper', `<div class="lg-node">${frame}<div class="chin">${button}</div></div>`],
  [
    'as the chin in the frame layer',
    `<div class="lg-node"><div class="layer">${frame}${button}</div></div>`,
  ],
])('measures the footer placed %s, never the card around it', (_form, markup) => {
  document.body.innerHTML = markup;
  const root = document.querySelector<HTMLElement>('.lg-node')!;
  const chin = document.querySelector<HTMLElement>('[data-testid="node-inner-wrapper"] + *')!;
  for (const element of root.querySelectorAll<HTMLElement>('*'))
    Object.defineProperty(element, 'offsetHeight', { value: element === chin ? 24 : 600 });
  const footer = new ComfyVueCubeEditorFooter(root, {} as CubeNode, () => undefined);
  expect(footer.getFlowHeight()).toBe(24);
  expect(root.querySelector('button')?.getAttribute('aria-label')).toBe('Edit Cube');
  footer.dispose();
});

test('duplicate footer actions retain native labels until one owner remains', () => {
  document.body.innerHTML =
    '<div class="lg-node">' + button + button + '<div class="lg-node">' + button + '</div></div>';
  const root = document.querySelector<HTMLElement>('.lg-node')!;
  const buttons = root.querySelectorAll('button');
  let calls = 0;
  const footer = new ComfyVueCubeEditorFooter(root, {} as CubeNode, () => {
    calls++;
  });
  buttons[0]!.click();
  expect(calls).toBe(0);
  expect(buttons[0]!.textContent).toBe('Enter');
  buttons[1]!.remove();
  buttons[2]!.click();
  buttons[0]!.click();
  expect(calls).toBe(1);
  root.append(buttons[1]!);
  buttons[0]!.click();
  expect(calls).toBe(1);
  expect(buttons[0]!.textContent).toBe('Enter');
  footer.dispose();
  footer.reconcile();
  buttons[0]!.click();
  expect(calls).toBe(1);
  expect(buttons[0]!.textContent).toBe('Enter');
});
