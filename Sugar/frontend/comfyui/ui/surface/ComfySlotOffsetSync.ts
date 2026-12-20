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
/** Keep the link ends of the cards SugarCubes restyles on the sockets those cards show. */
import { COMFY_NODE_CARD, comfyCardNodeId } from '../core/ComfyNodeCardLandmarks.js';
import { COMFY_SLOT_KEY, readComfySlotKey } from '../core/ComfyVueSlotElements.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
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
/** The layout store method a host that places link ends from published slot anchors defines. */
const DERIVED_ANCHORS_METHOD = /\bderivedSlotAnchorOf\s*\([\w$]+(?:\s*,\s*[\w$]+){3}\s*\)\s*\{/;
const ANCHOR_READ = /(?<![\w$])([\w$]+)\.derivedSlotAnchorOf\(/g;
const ANCHOR_PUBLICATION = /(?<![\w$])([\w$]+)\.setDerivedSlotAnchors\(/g;
const NODE_ELEMENT_TRACKING = /(?<![\w$])([\w$]+)\([\w$]+\.value,["'`]node["'`]\)/g;
const CUBE_CARD = `${COMFY_NODE_CARD}[data-sugarcube-node="true"]`;
/** A card whose link ends SugarCubes has published from its measured sockets. */
const MEASURED_SOCKETS = 'data-sc-measured-sockets';
/**
 * The cards whose sockets SugarCubes moves: Cube cards, cards it themes, and cards whose sockets
 * it measured while themed, which keep being measured once the theme is gone.
 */
const RESTYLED_CARD = `${CUBE_CARD}, ${COMFY_NODE_CARD}:is([data-sc-style-node], [${MEASURED_SOCKETS}])`;
/** Views that show a node's card away from its place on the graph. */
const OFF_GRAPH_VIEW = '.sugarcubes-cube-face__node-card, .sugarcubes-workflow-masonry';
type SlotOffsetSync = (card: HTMLElement, rootGraphId: unknown, nodeId: string) => void;
type SlotAnchors = Record<'input' | 'output', Map<number, { x: number; y: number }>>;

/** The host layout store that places a card's link ends at the slot anchors published for it. */
interface DerivedSlotAnchorStore {
  setDerivedSlotAnchors(rootGraphId: unknown, nodeId: unknown, anchors?: SlotAnchors): void;
}
const slotOffsetSyncs = new WeakMap<Document, Promise<SlotOffsetSync | null>>();

/** Follow the receiver the card reads and publishes through, or its node tracking helper. */
function slotLayoutBindings(source: string): ReadonlySet<string> {
  const readers = new Set<string>();
  for (const match of source.matchAll(ANCHOR_READ)) {
    if (match[1]) readers.add(match[1]);
  }
  const owners = new Set<string>();
  for (const match of source.matchAll(ANCHOR_PUBLICATION)) {
    if (match[1] && readers.has(match[1])) owners.add(match[1]);
  }
  if (owners.size || readers.size) return owners;
  // The earlier card passes its reactive node id to the element tracking composable.
  for (const match of source.matchAll(NODE_ELEMENT_TRACKING)) {
    if (match[1]) owners.add(match[1]);
  }
  return owners;
}

/**
 * Load the function a newer Comfy measures one card's sockets with.
 *
 * Comfy 1.57 replaced its function that re-measures every socket with one per card, which it
 * calls when the card's size changes. A Cube or a theme moves sockets inside a card whose size
 * can stay as it was, so SugarCubes calls the same function for the cards it restyles. Comfy keeps it private to one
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
    const declaresOffsets = (module: ComfyFrontendModule): boolean => pattern.test(module.source);
    const declaresAnchors = (module: ComfyFrontendModule): boolean =>
      DERIVED_ANCHORS_METHOD.test(module.source);
    const declares = (module: ComfyFrontendModule): boolean =>
      declaresOffsets(module) || declaresAnchors(module);
    const owner = nodeComponentUrl
      ? await findComfyFrontendModuleNear(nodeComponentUrl, declares, fetchText, slotLayoutBindings)
      : (
          await discoverComfyFrontendModules(
            documentRef,
            [{ key: 'slotLayout', matches: declares }],
            fetchText,
          )
        ).modules.get('slotLayout');
    if (!owner) return null;
    if (!declaresOffsets(owner))
      return await loadDerivedSlotAnchorSync(documentRef, owner, importModule);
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

/**
 * Load the newer form: a host that places each link end at the slot anchor its card publishes
 * from the row layout it computes, and measures no socket. A Cube, and a theme with its own row
 * heights and insets, put sockets elsewhere than that layout, so SugarCubes publishes the anchors
 * it measures on the cards it restyles to the host's own store, the one instance the host's
 * chunk exports.
 *
 * The host card publishes again whenever its own layout changes, as when a link connects, which
 * would put the link ends back where the computed layout has its rows. The store therefore takes
 * a restyled card's measured anchors in place of any the host publishes for it.
 */
async function loadDerivedSlotAnchorSync(
  documentRef: Document,
  owner: ComfyFrontendModule,
  importModule: ModuleImporter,
): Promise<SlotOffsetSync | null> {
  const stores = new Set(
    Object.values(await importModule(owner.url)).filter(isDerivedSlotAnchorStore),
  );
  if (stores.size > 1) throw new Error('Comfy slot layout store identity is ambiguous.');
  const [store] = stores;
  if (!store) return null;
  const publish = store.setDerivedSlotAnchors.bind(store);
  const publishMeasured = (card: HTMLElement, rootGraphId: unknown, nodeId: string): boolean => {
    const anchors = measureSlotAnchors(card, nodeId);
    if (!anchors) return false;
    card.setAttribute(MEASURED_SOCKETS, '');
    publish(rootGraphId, nodeId, anchors);
    return true;
  };
  store.setDerivedSlotAnchors = (rootGraphId, nodeId, anchors) => {
    const id = String(nodeId);
    const card = anchors ? findRestyledCard(documentRef, id) : null;
    if (!card || !publishMeasured(card, rootGraphId, id)) {
      publish(rootGraphId, nodeId, anchors);
      return;
    }
    // The host publishes as its layout changes, before it renders that change; the sockets are
    // measured again once the card shows it.
    documentRef.defaultView?.requestAnimationFrame(() => {
      if (card.isConnected) publishMeasured(card, rootGraphId, id);
    });
  };
  return (card, rootGraphId, nodeId) => {
    publishMeasured(card, rootGraphId, nodeId);
  };
}

/** Whether a card is one SugarCubes restyles where the graph shows it. */
function isRestyledGraphCard(card: HTMLElement): boolean {
  return card.matches(CUBE_CARD) || !card.closest(OFF_GRAPH_VIEW);
}

/** The restyled graph cards mounted in the document. */
function restyledCards(documentRef: Document): HTMLElement[] {
  return [...documentRef.querySelectorAll<HTMLElement>(RESTYLED_CARD)].filter(isRestyledGraphCard);
}

/** The mounted restyled card of one node; none for a node shown by Comfy's own card. */
function findRestyledCard(documentRef: Document, nodeId: string): HTMLElement | null {
  return restyledCards(documentRef).find((card) => comfyCardNodeId(card) === nodeId) ?? null;
}

/** Recognize the exported layout store by the two anchor methods it defines. */
function isDerivedSlotAnchorStore(value: unknown): value is DerivedSlotAnchorStore {
  return (
    isRecord(value) &&
    typeof value.setDerivedSlotAnchors === 'function' &&
    typeof value.derivedSlotAnchorOf === 'function'
  );
}

/**
 * Measure where a card shows its own sockets, as anchors from the node's position: an input on
 * the card's left edge and an output on its right, at the height of the socket's centre below
 * the title. None for a card that shows no socket of its own.
 */
function measureSlotAnchors(card: HTMLElement, nodeId: string): SlotAnchors | null {
  const rect = card.getBoundingClientRect();
  const scale = card.offsetWidth ? rect.width / card.offsetWidth : 0;
  if (scale <= 0) return null;
  const titleHeight = Number(typeof LiteGraph !== 'undefined' ? LiteGraph.NODE_TITLE_HEIGHT : 30);
  const anchors: SlotAnchors = { input: new Map(), output: new Map() };
  for (const socket of card.querySelectorAll<HTMLElement>(COMFY_SLOT_KEY)) {
    const key = readComfySlotKey(socket);
    if (key?.nodeId !== nodeId) continue;
    const box = socket.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    anchors[key.direction].set(key.index, {
      x: key.direction === 'input' ? 0 : card.offsetWidth,
      y: (box.top + box.height / 2 - rect.y) / scale - titleHeight,
    });
  }
  return anchors.input.size + anchors.output.size > 0 ? anchors : null;
}

/** Resolve a function that measures every mounted restyled card's sockets again. */
export async function loadRestyledCardSlotRemeasure(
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
    for (const card of restyledCards(documentRef)) {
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
export function deferredRestyledCardSlotRemeasure(
  documentRef: Document,
  fetchText: ComfyRuntimeTextFetcher,
  importModule: ModuleImporter,
  nodeComponentUrl: string,
): () => void {
  let remeasure: (() => void) | null = null;
  let requested = false;
  void loadRestyledCardSlotRemeasure(documentRef, fetchText, importModule, nodeComponentUrl).then(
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
