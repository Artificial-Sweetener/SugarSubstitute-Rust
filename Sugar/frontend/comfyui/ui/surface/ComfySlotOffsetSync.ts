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
import { comfyRuntimeReadiness } from '../core/ComfyRuntimeReadiness.js';

import { COMFY_NODE_CARD, comfyCardNodeId } from '../core/ComfyNodeCardLandmarks.js';
import { COMFY_SLOT_KEY, readComfySlotKey } from '../core/ComfyVueSlotElements.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import {
  discoverComfyFrontendModules,
  findComfyFrontendModuleNear,
  findComfyFrontendEntry,
  resolveComfyModuleReferences,
  type ComfyFrontendModule,
  type ComfyRuntimeTextFetcher,
} from './ComfyFrontendModuleGraph.js';
import { comfyRootGraphId, currentComfyNodeHost } from './ComfyNodeStateStore.js';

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
type SlotOffsetSync = (cards: readonly HTMLElement[], graph: unknown) => void;
type SlotAnchors = Record<'input' | 'output', Map<number, { x: number; y: number }>>;

/** The host layout store that places a card's link ends at the slot anchors published for it. */
interface DerivedSlotAnchorStore {
  setDerivedSlotAnchors(rootGraphId: unknown, nodeId: unknown, anchors?: SlotAnchors): void;
}
/** A loaded card remeasurement remains valid until its final owner releases it. */
export type CardRemeasure = (() => void) & { dispose?(): void };

interface SlotSession {
  entry: string | null;
  component: string | null;

  pending: Promise<SlotOffsetSync | null>;
  controller: AbortController;
  users: number;
  current(): boolean;
  retire(): void;
}
const slotOffsetSyncs = new WeakMap<Document, SlotSession>();

/** Invalidate positive, negative and in-flight work on the same explicit generation change. */
function slotSession(
  document: Document,
  read: ComfyRuntimeTextFetcher,
  load: ModuleImporter,
  component: string | null,
): SlotSession {
  const entry = findComfyFrontendEntry(document);
  const currentHost = currentComfyNodeHost(document);
  const script = Array.from(document.scripts).find((node) => node.src === entry);
  const previous = slotOffsetSyncs.get(document);
  if (
    previous &&
    previous.entry === entry &&
    previous.component === component &&
    previous.current()
  )
    return previous;
  previous?.retire();
  const controller = new AbortController();
  const ready = comfyRuntimeReadiness(document);
  const session: SlotSession = {
    entry,
    component,
    controller,
    users: 0,
    current: () =>
      !controller.signal.aborted &&
      (!script || (script.isConnected && script.src === entry)) &&
      currentHost(),
    pending: Promise.resolve().then(() =>
      loadComfySlotOffsetSync(document, read, load, component, controller.signal),
    ),
    retire() {
      ready.removeEventListener('abort', session.retire);
      if (slotOffsetSyncs.get(document) === session) slotOffsetSyncs.delete(document);
      controller.abort();
    },
  };
  slotOffsetSyncs.set(document, session);
  ready.addEventListener('abort', session.retire, { once: true });
  return session;
}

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
async function loadComfySlotOffsetSync(
  documentRef: Document,
  fetchText: ComfyRuntimeTextFetcher,
  importModule: ModuleImporter,
  nodeComponentUrl: string | null,
  lifetime: AbortSignal,
): Promise<SlotOffsetSync | null> {
  if (lifetime.aborted) return null;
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
  if (!owner || lifetime.aborted) return null;
  if (!declaresOffsets(owner))
    return await loadDerivedSlotAnchorSync(documentRef, owner, importModule, lifetime);
  const declarations = owner.source.matchAll(new RegExp(pattern, 'g'));
  const first = declarations.next().value;
  if (!first || !declarations.next().done || declaresAnchors(owner))
    throw new Error('Comfy card socket measurement is ambiguous.');
  const body = owner.source.slice(first.index + first[0].length, first.index + 900);
  const args = /^([\w$]+),([\w$]+),([\w$]+)\)\{/.exec(body);
  if (
    !args?.[1] ||
    !args[2] ||
    !args[3] ||
    !body.includes(args[1] + '.closest(') ||
    !body.includes('.querySelectorAll(') ||
    !body.includes('.getBoundingClientRect()') ||
    !body.includes('.updateNodeSlotOffsets(' + args[2] + ',' + args[3] + ',')
  )
    throw new Error('Unexpected Comfy card socket measurement.');
  const source = `${resolveComfyModuleReferences(owner.source, owner.url)}\nexport{${SLOT_OFFSETS_FUNCTION} as ${SLOT_OFFSETS_EXPORT}};\n`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  try {
    const sync = (await importModule(url))[SLOT_OFFSETS_EXPORT];
    if (typeof sync !== 'function' || sync.name !== SLOT_OFFSETS_FUNCTION || sync.length !== 3)
      throw new Error('Invalid Comfy socket export.');
    return !lifetime.aborted
      ? (cards, rootGraphId) => {
          for (const card of cards) {
            const nodeId = comfyCardNodeId(card);
            if (nodeId) Reflect.apply(sync, undefined, [card, rootGraphId, nodeId]);
          }
        }
      : null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

interface InstalledAnchors {
  store: DerivedSlotAnchorStore;
  inherited: boolean;
  publish: DerivedSlotAnchorStore['setDerivedSlotAnchors'];
  wrapper: DerivedSlotAnchorStore['setDerivedSlotAnchors'];
  subscribers: Set<AnchorSubscriber>;
}

interface AnchorSubscriber {
  document: Document;
  frame: number | null;
  cards: Map<string, WeakRef<HTMLElement> | null>;
  scheduled: Map<string, unknown>;
}

const publishers = new WeakMap<DerivedSlotAnchorStore, InstalledAnchors>();

/** Resolve one mounted card for the workflow the store is updating. */
function anchorOwner(binding: InstalledAnchors, graph: unknown, id: string) {
  if (graph == null || binding.store.setDerivedSlotAnchors !== binding.wrapper) return null;
  let owner: { subscriber: AnchorSubscriber; card: HTMLElement } | null = null;
  for (const subscriber of binding.subscribers) {
    const session = slotOffsetSyncs.get(subscriber.document);
    if (!session?.current()) {
      session?.retire();
      continue;
    }
    const card = subscriber.cards.get(id)?.deref();
    if (
      !card?.isConnected ||
      card.ownerDocument !== subscriber.document ||
      comfyCardNodeId(card) !== id ||
      !isRestyledGraphCard(card) ||
      comfyRootGraphId(subscriber.document) !== graph
    )
      continue;
    if (owner) return null;
    owner = { subscriber, card };
  }
  return owner;
}

/** Publish positions for the live subject through the unwrapped receiver. */
function publishMeasured(
  binding: InstalledAnchors,
  card: HTMLElement,
  graph: unknown,
  id: string,
): boolean {
  const anchors = measureSlotAnchors(card, id);
  if (!anchors) return false;
  card.setAttribute(MEASURED_SOCKETS, '');
  binding.publish.call(binding.store, graph, id, anchors);
  return true;
}

/** Reconcile a burst of host row publications once after Vue commits the new layout. */
function scheduleAnchors(
  binding: InstalledAnchors,
  subscriber: AnchorSubscriber,
  graph: unknown,
  id: string,
): void {
  const view = subscriber.document.defaultView;
  if (!view) return;
  subscriber.scheduled.set(id, graph);
  if (subscriber.frame !== null) return;
  subscriber.frame = view.requestAnimationFrame(() => {
    subscriber.frame = null;
    const pending = [...subscriber.scheduled];
    subscriber.scheduled.clear();
    for (const [nodeId, workflow] of pending) {
      const owner = anchorOwner(binding, workflow, nodeId);
      if (owner?.subscriber === subscriber) publishMeasured(binding, owner.card, workflow, nodeId);
    }
  });
}

/** Install just one wrapper on a shared receiver, preserving host writes on ambiguous ownership. */
function anchorPublisher(store: DerivedSlotAnchorStore): InstalledAnchors {
  const known = publishers.get(store);
  if (known) {
    if (store.setDerivedSlotAnchors !== known.wrapper)
      throw new Error('Comfy layout publisher was replaced.');
    return known;
  }
  const publish = store.setDerivedSlotAnchors;
  const binding: InstalledAnchors = {
    store,
    publish,
    inherited: !Object.hasOwn(store, 'setDerivedSlotAnchors'),
    subscribers: new Set(),
    wrapper(graph, node, anchors) {
      const id = String(node);
      const owner = anchors ? anchorOwner(binding, graph, id) : null;
      if (!owner || !publishMeasured(binding, owner.card, graph, id)) {
        publish.call(store, graph, node, anchors);
        return;
      }
      scheduleAnchors(binding, owner.subscriber, graph, id);
    },
  };
  const descriptor = Object.getOwnPropertyDescriptor(store, 'setDerivedSlotAnchors');
  if (descriptor ? !descriptor.writable : !Object.isExtensible(store))
    throw new Error('Comfy slot publisher cannot be safely replaced.');
  if (descriptor) store.setDerivedSlotAnchors = binding.wrapper;
  else
    Object.defineProperty(store, 'setDerivedSlotAnchors', {
      configurable: true,
      writable: true,
      value: binding.wrapper,
    });
  publishers.set(store, binding);
  return binding;
}

/** Refresh card identities only when the presenter requests layout, never on host store reads. */
function indexCards(subscriber: AnchorSubscriber, cards: readonly HTMLElement[]): void {
  subscriber.cards.clear();
  for (const card of cards) {
    const id = comfyCardNodeId(card);
    if (id) subscriber.cards.set(id, subscriber.cards.has(id) ? null : new WeakRef(card));
  }
}

/** Share the exported receiver and retain a separately disposable registration per document. */
async function loadDerivedSlotAnchorSync(
  documentRef: Document,
  owner: ComfyFrontendModule,
  importModule: ModuleImporter,
  lifetime: AbortSignal,
): Promise<SlotOffsetSync | null> {
  const fields = Object.getOwnPropertyDescriptors(await importModule(owner.url));
  const stores = new Set<DerivedSlotAnchorStore>();
  for (const field of Object.values(fields))
    if (isDerivedSlotAnchorStore(field.value)) stores.add(field.value);
  const [alias] = owner.importedNames ?? [];
  if (
    owner.importedNames &&
    (owner.importedNames.size !== 1 || !alias || !isDerivedSlotAnchorStore(fields[alias]?.value))
  )
    throw new Error('The installed card does not import a unique layout store.');
  if (stores.size > 1) throw new Error('Comfy slot layout store identity is ambiguous.');
  const [store] = stores;
  if (!store || lifetime.aborted) return null;
  const subscriber: AnchorSubscriber = {
    document: documentRef,
    frame: null,
    cards: new Map(),
    scheduled: new Map(),
  };
  indexCards(subscriber, restyledCards(documentRef));
  const binding = anchorPublisher(store);
  binding.subscribers.add(subscriber);
  lifetime.addEventListener(
    'abort',
    () => {
      if (subscriber.frame !== null)
        documentRef.defaultView?.cancelAnimationFrame(subscriber.frame);
      subscriber.scheduled.clear();
      subscriber.cards.clear();
      binding.subscribers.delete(subscriber);
      if (binding.subscribers.size) return;
      if (store.setDerivedSlotAnchors === binding.wrapper) {
        if (binding.inherited) Reflect.deleteProperty(store, 'setDerivedSlotAnchors');
        else store.setDerivedSlotAnchors = binding.publish;
      }
      publishers.delete(store);
    },
    { once: true },
  );
  return (cards, graph) => {
    indexCards(subscriber, cards);
    for (const id of subscriber.cards.keys()) {
      const current = anchorOwner(binding, graph, id);
      if (current?.subscriber === subscriber) publishMeasured(binding, current.card, graph, id);
    }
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
  cancel?: AbortSignal,
): Promise<CardRemeasure> {
  const session = slotSession(documentRef, fetchText, importModule, nodeComponentUrl);
  session.users++;
  const leave = () => {
    if (--session.users === 0) session.retire();
  };
  if (cancel?.aborted) {
    leave();
    throw new Error('Comfy slot acquisition was cancelled.');
  }
  cancel?.addEventListener('abort', leave, { once: true });
  let sync: SlotOffsetSync | null;
  try {
    sync = await session.pending;
  } catch (error: unknown) {
    if (!cancel?.aborted) session.users--;
    throw error;
  } finally {
    cancel?.removeEventListener('abort', leave);
  }
  if (cancel?.aborted) throw new Error('Comfy slot acquisition was cancelled.');
  const lifetime = session.controller.signal;
  if (!session.current()) {
    session.retire();
    throw new Error('Comfy slot acquisition was retired.');
  }
  let disposed = false;
  const remeasure = () => {
    if (disposed || lifetime.aborted || !sync) return;
    if (!session.current()) {
      session.retire();
      return;
    }
    const rootGraphId = comfyRootGraphId(documentRef);
    if (rootGraphId !== null) sync(restyledCards(documentRef), rootGraphId);
  };
  return Object.assign(remeasure, {
    dispose() {
      if (disposed) return;
      disposed = true;
      if (--session.users === 0 && sync) session.retire();
    },
  });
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
): CardRemeasure {
  let remeasure: CardRemeasure | null = null;
  let requested = false;
  const cancellation = new AbortController();
  let retired = false;
  void loadRestyledCardSlotRemeasure(
    documentRef,
    fetchText,
    importModule,
    nodeComponentUrl,
    cancellation.signal,
  ).then(
    (loaded) => {
      if (retired) {
        loaded.dispose?.();
        return;
      }
      remeasure = loaded;
      if (requested) loaded();
    },
    () => undefined,
  );
  return Object.assign(
    () => {
      if (retired) return;
      if (remeasure) remeasure();
      else requested = true;
    },
    {
      dispose() {
        retired = true;
        cancellation.abort();
        remeasure?.dispose?.();
        remeasure = null;
      },
    },
  );
}
