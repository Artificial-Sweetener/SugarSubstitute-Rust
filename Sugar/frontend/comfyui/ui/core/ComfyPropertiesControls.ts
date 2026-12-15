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
/** Identify native Properties controls in their toolbar and relocated panel. */
import { toolbarSurface } from './ToolbarSurface.js';
import { COMFY_ACTION_BAR } from './ComfyToolbarLandmarks.js';

const right = 'lucide--panel-right';
const left = 'lucide--panel-left';
/** The two native surfaces that can hold the Properties toggle. */
export const COMFY_PROPERTIES_SURFACES = `${COMFY_ACTION_BAR}, [data-testid="properties-panel"]`;

/** Preserve token matching for descendants during one-off DOM queries. */
const icon = `i[class~="icon-[${right}]"], i[class~="icon-[${left}]"]`;

/** Class selectors keep Chromium :has() invalidation scoped during prompt editing. */
export const COMFY_PROPERTIES_STYLE_ICON = `i:is(.icon-\\[${right}\\], .icon-\\[${left}\\])`;

/** Search each native surface independently, including nested icons and disabled buttons. */
export function comfyPropertiesButtons(document: Document): Set<HTMLButtonElement> {
  const surface = toolbarSurface(document);
  if (!surface) return new Set();
  const targets = [
    ...surface.graph.querySelectorAll<HTMLElement>(COMFY_PROPERTIES_SURFACES),
  ].filter(
    (element) =>
      element === surface.bar ||
      (!element.matches(COMFY_ACTION_BAR) &&
        !element.closest('[hidden],[inert],[aria-hidden="true"]')),
  );
  return new Set(
    targets.flatMap((surface) =>
      [...surface.querySelectorAll<HTMLButtonElement>('button')].filter((button) =>
        button.querySelector(icon),
      ),
    ),
  );
}
