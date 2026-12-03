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
/** ComfyUI's Reka tooltips are read, placed and relabelled like the PrimeVue ones they replaced. */
import { expect, jest, test } from '@jest/globals';

import { PrimeVueTooltipPresentationAdapter } from '../../../frontend/comfyui/ui/affordance/PrimeVueTooltipPresentationAdapter.js';
import { describingComfyTooltipTexts } from '../../../frontend/comfyui/ui/core/ComfyTooltipParts.js';
import {
  PointerTooltipPlacement,
  TOOLTIP_POINTER_OFFSET,
} from '../../../frontend/comfyui/ui/surface/appearance/PointerTooltipPlacement.js';

/** Open a tooltip for `owner` in the DOM ComfyUI's Reka tooltip component produces. */
function openRekaTooltip(owner: HTMLElement, text: string): HTMLElement {
  const portal = document.createElement('div');
  portal.className = 'pointer-events-none';
  portal.innerHTML = `
    <div data-reka-popper-content-wrapper style="position:fixed;left:0;top:0;transform:translate(57px,580px)">
      <div data-slot="tooltip-content" data-testid="tooltip-content">
        <div data-testid="tooltip-text"></div>
        <span><svg></svg></span>
        <span id="reka-tooltip-${String(document.querySelectorAll('[role=tooltip]').length)}" role="tooltip">
          <div data-testid="tooltip-text"></div>
          <span><svg></svg></span>
        </span>
      </div>
    </div>`;
  for (const part of portal.querySelectorAll('[data-testid="tooltip-text"]'))
    part.textContent = text;
  const named = portal.querySelector('[role="tooltip"]');
  if (!named) throw new Error('The tooltip has no named copy');
  owner.setAttribute('aria-describedby', named.id);
  document.body.append(portal);
  return portal;
}

function rekaOwner(label: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.setAttribute('data-grace-area-trigger', '');
  button.setAttribute('aria-label', label);
  document.body.append(button);
  return button;
}

test('an owner is described by the drawn text of its Reka tooltip and by the hidden copy', () => {
  const owner = rekaOwner('Fit View');
  expect(describingComfyTooltipTexts(document, owner)).toEqual([]);
  const tooltip = openRekaTooltip(owner, 'Fit View (.)');
  const texts = describingComfyTooltipTexts(document, owner);
  expect(texts.map((text) => text.textContent)).toEqual(['Fit View (.)', 'Fit View (.)']);
  expect(texts[0]?.parentElement?.matches('[data-slot="tooltip-content"]')).toBe(true);
  tooltip.remove();
  owner.remove();
});

test('a Reka tooltip is placed beside the pointer on its positioned wrapper', async () => {
  const placement = new PointerTooltipPlacement(document);
  const owner = rekaOwner('Fit View');
  document.dispatchEvent(new MouseEvent('pointermove', { clientX: 400, clientY: 300 }));
  const tooltip = openRekaTooltip(owner, 'Fit View (.)');
  await Promise.resolve();
  const wrapper = tooltip.querySelector<HTMLElement>('[data-reka-popper-content-wrapper]');
  const content = tooltip.querySelector<HTMLElement>('[data-slot="tooltip-content"]');
  expect(wrapper?.hasAttribute('data-sc-pointer-tooltip')).toBe(true);
  expect(content?.hasAttribute('data-sc-pointer-tooltip')).toBe(true);
  expect([
    wrapper?.style.getPropertyValue('--sc-pointer-tooltip-left'),
    wrapper?.style.getPropertyValue('--sc-pointer-tooltip-top'),
  ]).toEqual([
    `${String(400 + TOOLTIP_POINTER_OFFSET.x)}px`,
    `${String(300 + TOOLTIP_POINTER_OFFSET.y)}px`,
  ]);
  // ComfyUI's own transform is left for it to keep writing.
  expect(wrapper?.style.transform).toBe('translate(57px,580px)');
  placement.dispose();
  tooltip.remove();
  owner.remove();
});

test('a relabelled button gives each Reka tooltip that opens its label and restores the host text', async () => {
  const warn = jest.fn();
  const adapter = new PrimeVueTooltipPresentationAdapter({ document, logger: { warn } });
  const owner = rekaOwner('Publish subgraph');
  const state = adapter.capture(owner);
  const open = openRekaTooltip(owner, 'Publish subgraph');
  adapter.present(owner, 'Save Cube');
  expect(owner.getAttribute('aria-label')).toBe('Save Cube');
  expect(describingComfyTooltipTexts(document, owner).map((text) => text.textContent)).toEqual([
    'Save Cube',
    'Save Cube',
  ]);
  open.remove();
  const reopened = openRekaTooltip(owner, 'Publish subgraph');
  await Promise.resolve();
  expect(describingComfyTooltipTexts(document, owner).map((text) => text.textContent)).toEqual([
    'Save Cube',
    'Save Cube',
  ]);
  adapter.restore(owner, state);
  expect(owner.getAttribute('aria-label')).toBe('Publish subgraph');
  expect(describingComfyTooltipTexts(document, owner).map((text) => text.textContent)).toEqual([
    'Publish subgraph',
    'Publish subgraph',
  ]);
  reopened.remove();
  const later = openRekaTooltip(owner, 'Publish subgraph');
  await Promise.resolve();
  expect(describingComfyTooltipTexts(document, owner)[0]?.textContent).toBe('Publish subgraph');
  expect(warn).not.toHaveBeenCalled();
  later.remove();
  owner.remove();
});
