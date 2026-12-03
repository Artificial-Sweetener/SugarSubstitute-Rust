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
/** Resolve the installed Comfy runtime modules used by native Nodes 2.0. */
/** Have Comfy measure a Cube card's sockets again with the function it measures its own with. */
import { COMFY_NODE_CARD, comfyCardNodeId } from '../core/ComfyNodeCardLandmarks.js';
import type { UnknownRecord } from '../types/common.js';
import {
  discoverComfyFrontendModules,
  findComfyFrontendModuleNear,
  resolveComfyModuleReferences,
  type ComfyFrontendModule,
  type ComfyRuntimeTextFetcher,
} from './ComfyFrontendModuleGraph.js';
import { comfyRootGraphId } from './ComfyNodeStateStore.js';

type ModuleImporter = (url: string) => Promise<UnknownRecord>;

const SLOT_OFFSETS_FUNCTION = 'syncSlotOffsets';
const SLOT_OFFSETS_EXPORT = 'sugarcubesSyncSlotOffsets';
const CUBE_CARD = `${COMFY_NODE_CARD}[data-sugarcube-node="true"]`;
type SlotOffsetSync = (card: HTMLElement, rootGraphId: unknown, nodeId: string) => void;
const slotOffsetSyncs = new WeakMap<Document, Promise<SlotOffsetSync | null>>();

/**
 * Load the function a newer Comfy measures one card's sockets with.
 *
 * Comfy 1.57 replaced its function that re-measures every socket with one per card, which it
 * calls when the card's size changes. A Cube moves sockets inside a card whose size stays as it
 * was, so SugarCubes calls the same function for its Cube cards. Comfy keeps it private to one
 * chunk; like the node component, it is exported from a copy of that chunk whose imports are
 * Comfy's own modules, so it writes to Comfy's one layout store.
 */
function loadComfySlotOffsetSync(
  documentRef: Document,
  fetchText: ComfyRuntimeTextFetcher,
  importModule: ModuleImporter,
  nodeComponentUrl: string | null,
): Promise<SlotOffsetSync | null> {
  const known = slotOffsetSyncs.get(documentRef);
  if (known) return known;
  const pending = (async (): Promise<SlotOffsetSync | null> => {
    const pattern = new RegExp(`function\\s+${SLOT_OFFSETS_FUNCTION}\\s*\\(`);
    const declares = (module: ComfyFrontendModule): boolean => pattern.test(module.source);
    // The node component calls the function, so its chunk or one that chunk imports declares it.
    let owner =
      (nodeComponentUrl === null
        ? null
        : await findComfyFrontendModuleNear(nodeComponentUrl, declares, fetchText)) ?? undefined;
    try {
      owner ??= (
        await discoverComfyFrontendModules(
          documentRef,
          [{ key: 'slotOffsets', matches: declares }],
          fetchText,
        )
      ).modules.get('slotOffsets');
    } catch {
      // A module graph that cannot be walked holds no function to borrow; Comfy's own
      // measurement stands.
    }
    if (!owner) return null;
    const source = `${resolveComfyModuleReferences(owner.source, owner.url)}\nexport{${SLOT_OFFSETS_FUNCTION} as ${SLOT_OFFSETS_EXPORT}};\n`;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    try {
      const sync = (await importModule(url))[SLOT_OFFSETS_EXPORT];
      return typeof sync === 'function'
        ? (card, rootGraphId, nodeId) => {
            Reflect.apply(sync, undefined, [card, rootGraphId, nodeId]);
          }
        : null;
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  slotOffsetSyncs.set(documentRef, pending);
  pending.catch(() => {
    if (slotOffsetSyncs.get(documentRef) === pending) slotOffsetSyncs.delete(documentRef);
  });
  return pending;
}

/** Resolve a function that has Comfy measure every mounted Cube card's sockets again. */
export async function loadCubeCardSlotRemeasure(
  documentRef: Document,
  fetchText: ComfyRuntimeTextFetcher,
  importModule: ModuleImporter,
  nodeComponentUrl: string | null = null,
): Promise<() => void> {
  const sync = await loadComfySlotOffsetSync(
    documentRef,
    fetchText,
    importModule,
    nodeComponentUrl,
  );
  return () => {
    const rootGraphId = comfyRootGraphId(documentRef);
    if (!sync || rootGraphId === null) return;
    for (const card of documentRef.querySelectorAll<HTMLElement>(CUBE_CARD)) {
      const nodeId = comfyCardNodeId(card);
      if (nodeId) sync(card, rootGraphId, nodeId);
    }
  };
}

/**
 * The same re-measurement, usable at once. Finding Comfy's per-card function reads and copies
 * one of its chunks, which must not hold back the renderer; a request made before it is ready
 * is carried out when it is.
 */
export function deferredCubeCardSlotRemeasure(
  documentRef: Document,
  fetchText: ComfyRuntimeTextFetcher,
  importModule: ModuleImporter,
  nodeComponentUrl: string,
): () => void {
  let remeasure: (() => void) | null = null;
  let requested = false;
  void loadCubeCardSlotRemeasure(documentRef, fetchText, importModule, nodeComponentUrl).then(
    (loaded) => {
      remeasure = loaded;
      if (requested) loaded();
    },
    () => undefined,
  );
  return () => {
    if (remeasure) remeasure();
    else requested = true;
  };
}
