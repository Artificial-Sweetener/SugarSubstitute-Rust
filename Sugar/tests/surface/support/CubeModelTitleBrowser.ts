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
/** Lay a Cube's model badge and name out in a real browser for its layout test. */
import { resolveCubeModelTitle } from '../../../frontend/comfyui/ui/cube/CubeModelTitlePresentation.js';
import { createCubeModelTitleElement } from '../../../frontend/comfyui/ui/surface/CubeModelPillDomRenderer.js';

/** How wide one part's text is, and how much of that width its box shows. */
interface PartWidth {
  needed: number;
  shown: number;
}

export interface CubeTitleLayout {
  width: number;
  badge: PartWidth;
  name: PartWidth;
}

declare global {
  interface Window {
    layOutCubeTitle(input: { model: string; title: string; room: number }): CubeTitleLayout;
  }
}

window.layOutCubeTitle = ({ model, title, room }) => {
  const header = document.createElement('div');
  header.style.width = `${String(room)}px`;
  const element = createCubeModelTitleElement(
    document,
    resolveCubeModelTitle({ targetModel: model, title }),
  );
  header.append(element);
  document.body.replaceChildren(header);
  const part = (selector: string): PartWidth => {
    const box = element.querySelector<HTMLElement>(selector);
    if (!box) throw new Error(`The title has no ${selector}`);
    return { needed: box.scrollWidth, shown: box.clientWidth };
  };
  return {
    width: element.getBoundingClientRect().width,
    badge: part('.sugarcubes-model-title__pill-label'),
    name: part('.sugarcubes-model-title__name'),
  };
};
