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
/** Open Comfy's own node menu for one Cube. */
import type { ComfyNode } from '../types/graph.js';
import type { UnknownRecord } from '../types/common.js';
import {
  findComfyFrontendModuleNear,
  NativeRendererCompatibilityError,
} from './ComfyFrontendModuleGraph.js';
import { declaresComfyNodeMenu, resolveComfyNodeMenuFunction } from './ComfyRuntimeFunctions.js';

/** Show the node menu of the current selection where the event happened. */
export type ComfyNodeMenuOpener = (event: MouseEvent) => void;

/** A card's own right-click handler takes the event, selects its node and then opens the menu. */
const CARD_MENU_HANDLER =
  /\bhandleContextMenu=([\w$]+)=>\{\1\.preventDefault\(\),\1\.stopPropagation\(\),[\w$]+\(\1,[\w$.]+\),([\w$]+)\(\1[,)]/g;

/** Name the function the card opens its menu with, so that only its module is read. */
function cardMenuBindings(source: string): ReadonlySet<string> {
  return new Set([...source.matchAll(CARD_MENU_HANDLER)].flatMap((match) => match[2] ?? []));
}

/** Follow Comfy's card component to the function it opens its node menu with. */
export async function loadComfyNodeMenu(
  nodeComponentUrl: string,
  fetchText: (url: string) => Promise<string>,
  importModule: (url: string) => Promise<UnknownRecord>,
): Promise<ComfyNodeMenuOpener> {
  const owner = await findComfyFrontendModuleNear(
    nodeComponentUrl,
    (module) => declaresComfyNodeMenu(module.source),
    fetchText,
    cardMenuBindings,
  );
  const open = owner && resolveComfyNodeMenuFunction(await importModule(owner.url), owner.source);
  if (!open) throw new NativeRendererCompatibilityError('Comfy node menu is unavailable.');
  return (event) => {
    open(event);
  };
}

interface ComfyCubeMenuOptions {
  /** Make the Cube part of Comfy's selection and report whether it is. */
  select(cube: ComfyNode): boolean;
  load(): Promise<ComfyNodeMenuOpener>;
  logger: Pick<Console, 'warn'>;
}

/** Comfy's node menu acts on the selection, so the Cube is selected before the menu opens. */
export class ComfyCubeMenu {
  #opener: Promise<ComfyNodeMenuOpener> | null = null;

  constructor(private readonly options: ComfyCubeMenuOptions) {}

  /** Find Comfy's function ahead of the first right-click. A failure is reported when it matters. */
  prepare(): void {
    this.#load().catch(() => undefined);
  }

  /** Open the menu for this Cube, or none at all when Comfy cannot select it. */
  async open(cube: ComfyNode, event: MouseEvent): Promise<void> {
    if (!this.options.select(cube)) return;
    try {
      (await this.#load())(event);
    } catch (error: unknown) {
      this.options.logger.warn("SugarCubes could not open Comfy's node menu.", { error });
    }
  }

  /** Share one search, and search again after a failure. */
  #load(): Promise<ComfyNodeMenuOpener> {
    if (this.#opener) return this.#opener;
    const pending = this.options.load();
    this.#opener = pending;
    pending.catch(() => {
      if (this.#opener === pending) this.#opener = null;
    });
    return pending;
  }
}
