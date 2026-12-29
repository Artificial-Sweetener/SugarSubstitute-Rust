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
/** Prove whose menu a right-click on a projected card opens. */
import { jest } from '@jest/globals';
import {
  containMenuGesture,
  menuSurface,
  routeMenus,
} from '../../../frontend/comfyui/ui/menus/MenuDispatcher.js';
import { ComfyVueNodeCardRenderer } from '../../../frontend/comfyui/ui/surface/ComfyVueNodeCardRenderer.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

/** Mount one card the way Comfy renders it: its own menu listener sits on the card's root. */
function mountCard(cube?: ComfyNode, supplied?: HTMLElement) {
  const target = document.createElement('div');
  const root = document.createElement('div');
  root.className = 'lg-node';
  const field = document.createElement('div');
  root.append(field, ...(supplied ? [supplied] : []));
  document.body.append(target);
  const comfy = jest.fn((event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  });
  root.addEventListener('contextmenu', comfy);
  const openCubeMenu = jest.fn();
  const renderer = new ComfyVueNodeCardRenderer({
    component: { __name: 'LGraphNode' },
    appContext: {},
    openCubeMenu,
    runtime: {
      h: () => ({}),
      render: (vnode) => {
        if (vnode !== null) target.append(root);
      },
      extractVueNodeData: () => ({ id: 'inside', widgets: [] }),
    },
  });
  const node: ComfyNode = {
    id: 'inside',
    widgets: supplied ? [{ name: 'drawn', type: 'custom', element: supplied }] : [],
  };
  const mount = renderer.mount(target, node, {
    preserveNativeBody: true,
    ...(cube ? { cube } : {}),
  });
  return {
    root,
    field,
    comfy,
    openCubeMenu,
    release: () => {
      mount.unmount();
      target.remove();
    },
    unmount: () => mount.unmount(),
  };
}

const rightClick = (element: HTMLElement): MouseEvent => {
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  element.dispatchEvent(event);
  return event;
};

describe('the menu of a projected card', () => {
  test('a right-click anywhere on the card opens the menu of the Cube that shows it', () => {
    const cube: ComfyNode = { id: 'cube' };
    const card = mountCard(cube);
    for (const place of [card.root, card.field]) {
      const event = rightClick(place);
      expect(card.openCubeMenu).toHaveBeenLastCalledWith(cube, event);
      expect(event.defaultPrevented).toBe(true);
    }
    expect(card.openCubeMenu).toHaveBeenCalledTimes(2);
    expect(card.comfy).not.toHaveBeenCalled();
    card.unmount();
    rightClick(card.field);
    expect(card.openCubeMenu).toHaveBeenCalledTimes(2);
    card.release();
  });

  test("a card of a node on the graph itself keeps Comfy's own menu", () => {
    const card = mountCard();
    rightClick(card.field);
    expect(card.comfy).toHaveBeenCalledTimes(1);
    expect(card.openCubeMenu).not.toHaveBeenCalled();
    card.release();
  });

  test('titles, text fields and nested controls answer before the card', () => {
    const card = mountCard({ id: 'cube' });
    const claim = (event: Event): void => event.preventDefault();
    for (const release of [
      routeMenus(document, 'card', claim),
      routeMenus(document, 'field', claim),
      menuSurface(card.field, claim),
      containMenuGesture(card.field),
    ]) {
      rightClick(card.field);
      release();
    }
    expect(card.openCubeMenu).not.toHaveBeenCalled();
    expect(card.comfy).not.toHaveBeenCalled();
    rightClick(card.field);
    expect(card.openCubeMenu).toHaveBeenCalledTimes(1);
    card.release();
  });

  test('a widget a node pack draws answers first, and the card takes what it leaves', () => {
    const cube: ComfyNode = { id: 'cube' };
    const drawn = document.createElement('canvas');
    let handles = true;
    const pack = jest.fn((event: Event) => {
      if (handles) event.preventDefault();
    });
    drawn.addEventListener('contextmenu', pack);
    const card = mountCard(cube, drawn);
    rightClick(drawn);
    expect(pack).toHaveBeenCalledTimes(1);
    expect(card.openCubeMenu).not.toHaveBeenCalled();
    handles = false;
    const event = rightClick(drawn);
    expect(card.openCubeMenu).toHaveBeenCalledWith(cube, event);
    expect(event.defaultPrevented).toBe(true);
    expect(card.comfy).not.toHaveBeenCalled();
    card.release();
  });
});
