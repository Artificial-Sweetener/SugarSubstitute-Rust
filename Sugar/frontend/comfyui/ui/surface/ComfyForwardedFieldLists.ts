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
/**
 * Show another node's fields on a projected card through Comfy's own field list.
 *
 * A Comfy that keeps node state in a store draws a card's fields from that node's stored field
 * ids and ignores a field list handed to the card. Its field list component accepts explicit
 * field ids for one node, which is how Comfy's own app mode lists chosen inputs. Each forwarded
 * field is one such list, placed after the card's own fields and named for the field it stands
 * in for.
 */
import { COMFY_CARD_FIELDS } from '../core/ComfyNodeCardLandmarks.js';
import { mountedComfyStore } from '../core/ComfyPiniaStores.js';
import { comfyVueComponent } from '../core/ComfyVueComponents.js';
import { mountedVueTree, vueMountById } from '../core/ComfyVueMount.js';
import { comfyGraphId } from '../graph/ComfyGraphIdentity.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';
import {
  comfyNodeStateLookup,
  registeredComfyNodeState,
  type ComfyNodeStateLookup,
} from './ComfyNodeStateStore.js';
import type { ComfyVueRenderRuntime } from './ComfyRuntimeFunctions.js';
import { findVueComponent } from './ComfyVueTree.js';

/** One field owned by `node` under `name`, shown on the card as `targetName`. */
export interface ForwardedField {
  readonly node: ComfyNode;
  readonly name: string;
  readonly targetName: string;
}

/** Mark the element that holds one forwarded field with the name it is shown under. */
export const FORWARDED_FIELD_ATTRIBUTE = 'data-sc-forwarded-field';

interface FieldValueStore {
  ids(rootGraphId: unknown, nodeId: unknown): readonly unknown[];
  name(id: unknown): unknown;
}

/** Resolve Comfy's stored field ids, or null on a Comfy that keeps no such store. */
function comfyFieldValueStore(document: Document): FieldValueStore | null {
  const store = mountedComfyStore(vueMountById(document), 'widgetValue');
  if (
    !isRecord(store) ||
    typeof store.getNodeWidgetIds !== 'function' ||
    typeof store.getWidget !== 'function'
  )
    return null;
  const ids = store.getNodeWidgetIds,
    widget = store.getWidget;
  return {
    ids: (rootGraphId, nodeId) => {
      const found: unknown = Reflect.apply(ids, store, [rootGraphId, nodeId]);
      return Array.isArray(found) ? found : [];
    },
    name: (id) => {
      const state: unknown = Reflect.apply(widget, store, [id]);
      return isRecord(state) ? state.name : undefined;
    },
  };
}

/** Find the stored id of one named field of a node in its root workflow. */
export function comfyStoredFieldId(store: FieldValueStore, node: ComfyNode, name: string): unknown {
  const graph = comfyNodeGraph(node);
  if (!graph) return undefined;
  const root: unknown = Reflect.get(graph, 'rootGraph');
  const rootGraphId = isRecord(root) ? comfyGraphId(root) : comfyGraphId(graph);
  return store.ids(rootGraphId, comfyNodeId(node)).find((id) => store.name(id) === name);
}

/** Mark a row of the card's own list that a forwarded field stands in for. */
export const FORWARDED_REPLACED_ATTRIBUTE = 'data-sc-forwarded-replaced';

interface ShownField {
  readonly targetName: string;
  /** The field's own name on the node that owns it, which Comfy shows as its label. */
  readonly name: string;
  readonly state: UnknownRecord;
  /** Kept as one array for as long as the field is shown, so Comfy's list is not redrawn. */
  readonly ids: readonly unknown[];
}

/** Keep one mounted set of forwarded field lists on a projected card. */
export class ComfyForwardedFieldLists {
  readonly #host: HTMLElement;
  readonly #lookup: ComfyNodeStateLookup | null;
  readonly #store: FieldValueStore | null;
  #shown: readonly ShownField[] = [];
  #root: (() => unknown) | null = null;
  #revision = 0;
  #labels: MutationObserver | null = null;
  #replaced = new Set<HTMLElement>();

  /** Bind the lists to the card's document, Vue renderer and application context. */
  constructor(
    private readonly document: Document,
    private readonly vue: ComfyVueRenderRuntime,
    private readonly appContext: UnknownRecord,
  ) {
    this.#host = document.createElement('div');
    this.#host.className = 'sugarcubes-forwarded-fields';
    this.#lookup = comfyNodeStateLookup(document);
    this.#store = comfyFieldValueStore(document);
  }

  /** Whether this Comfy draws fields from stored ids, so forwarded fields need their own lists. */
  get applies(): boolean {
    return this.#lookup !== null && this.#store !== null;
  }

  /**
   * Show exactly these forwarded fields after the card's own, or none.
   *
   * A card refreshes often, and redrawing a field discards text typed into it but not yet
   * committed, so the lists are drawn again only when the fields they show change.
   */
  reconcile(target: HTMLElement, fields: readonly ForwardedField[], leading = false): void {
    const lookup = this.#lookup,
      store = this.#store;
    if (!lookup || !store) return;
    const component = this.#fieldList(target);
    const shown = component
      ? fields.flatMap((field): ShownField[] => {
          const state = registeredComfyNodeState(lookup, field.node);
          const id = comfyStoredFieldId(store, field.node, field.name);
          if (!state || id === undefined) return [];
          const kept = this.#shown.find(
            (entry) =>
              entry.targetName === field.targetName && entry.state === state && entry.ids[0] === id,
          );
          return [kept ?? { targetName: field.targetName, name: field.name, state, ids: [id] }];
        })
      : [];
    if (!component || !shown.length) {
      this.#shown = [];
      this.#clear();
      return;
    }
    const own = target.querySelector<HTMLElement>(COMFY_CARD_FIELDS.list);
    const anchor = own && !this.#host.contains(own) ? own : null;
    if (anchor) {
      // Forwarded fields that come first on the node come first on the card.
      if (leading) {
        if (anchor.previousElementSibling !== this.#host) anchor.before(this.#host);
      } else if (anchor.nextElementSibling !== this.#host) anchor.after(this.#host);
      this.#replace(anchor, shown);
    } else if (!this.#host.isConnected) {
      (target.firstElementChild ?? target).append(this.#host);
    }
    this.#labels ??= this.#observeLabels();
    const unchanged =
      this.#root !== null &&
      shown.length === this.#shown.length &&
      shown.every((entry, index) => entry === this.#shown[index]);
    this.#shown = shown;
    if (unchanged) return;
    this.#root ??= Object.assign(() => this.#describe(component), { props: ['revision'] });
    const vnode = this.vue.h(this.#root, { revision: ++this.#revision });
    if (isRecord(vnode)) vnode.appContext = this.appContext;
    this.vue.render(vnode, this.#host);
  }

  /** Release every forwarded list and its element. */
  dispose(): void {
    this.#shown = [];
    this.#clear();
  }

  #clear(): void {
    this.#labels?.disconnect();
    this.#labels = null;
    for (const row of this.#replaced) row.removeAttribute(FORWARDED_REPLACED_ATTRIBUTE);
    this.#replaced.clear();
    if (this.#root) this.vue.render(null, this.#host);
    this.#root = null;
    this.#host.remove();
  }

  /** Mark the rows of the card's own list that forwarded fields stand in for, and only those. */
  #replace(own: HTMLElement, shown: readonly ShownField[]): void {
    const names = new Set(shown.map((field) => field.targetName));
    const current = new Set<HTMLElement>();
    for (const row of own.querySelectorAll<HTMLElement>('[data-widget-name]')) {
      const name = row.getAttribute('data-widget-name');
      if (name && names.has(name)) current.add(row);
    }
    for (const row of this.#replaced)
      if (!current.has(row)) row.removeAttribute(FORWARDED_REPLACED_ATTRIBUTE);
    for (const row of current)
      if (!row.hasAttribute(FORWARDED_REPLACED_ATTRIBUTE))
        row.setAttribute(FORWARDED_REPLACED_ATTRIBUTE, '');
    this.#replaced = current;
  }

  /** Label each forwarded field with the name it stands in for as Comfy draws its rows. */
  #observeLabels(): MutationObserver {
    const Observer = this.document.defaultView?.MutationObserver ?? MutationObserver;
    const observer = new Observer(() => this.#label());
    observer.observe(this.#host, { childList: true, subtree: true, characterData: true });
    return observer;
  }

  #label(): void {
    for (const field of this.#shown) {
      const holder = [
        ...this.#host.querySelectorAll<HTMLElement>('[' + FORWARDED_FIELD_ATTRIBUTE + ']'),
      ].find((element) => element.getAttribute(FORWARDED_FIELD_ATTRIBUTE) === field.targetName);
      const label = holder?.querySelector<HTMLElement>(COMFY_CARD_FIELDS.label);
      if (!label || label.childElementCount > 0) continue;
      for (const node of label.childNodes)
        if (node.nodeType === 3 && node.nodeValue?.trim() === field.name)
          node.nodeValue = field.targetName;
    }
  }

  /** Comfy's field list component, taken from a mounted card of the same application. */
  #fieldList(target: HTMLElement): unknown {
    const mount = target.closest<HTMLElement>('.sugarcubes-cube-face__native-card-mount') ?? target;
    const app = vueMountById(this.document);
    for (const root of [mount, app]) {
      const tree: unknown = root ? mountedVueTree(root) : null;
      const found = findVueComponent(tree, comfyVueComponent.nodeWidgets);
      if (found && isRecord(found.type)) return found.type;
    }
    return null;
  }

  /** One list per forwarded field, each naming the field it stands in for. */
  #describe(component: unknown): unknown {
    return this.vue.h(
      'div',
      { class: 'sugarcubes-forwarded-fields__lists' },
      this.#shown.map((field) =>
        this.vue.h(
          'div',
          { key: field.targetName, [FORWARDED_FIELD_ATTRIBUTE]: field.targetName },
          [this.vue.h(component, { nodeData: field.state, widgetIds: field.ids })],
        ),
      ),
    );
  }
}
