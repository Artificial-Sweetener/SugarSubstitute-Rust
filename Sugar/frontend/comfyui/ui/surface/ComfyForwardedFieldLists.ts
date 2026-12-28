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
import { HostSurfaceObserver } from '../core/HostSurfaceObserver.js';
import { COMFY_CARD_FIELDS, COMFY_NODE_CARD } from '../core/ComfyNodeCardLandmarks.js';
import { mountedComfyStore } from '../core/ComfyPiniaStores.js';
import { comfyVueComponent } from '../core/ComfyVueComponents.js';
import { mountedVueTree, vueMountById } from '../core/ComfyVueMount.js';
import { comfyGraphId } from '../graph/ComfyGraphIdentity.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { comfyNodeId } from '../graph/ComfyNodeIdentity.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyNode, ComfyWidget } from '../types/graph.js';
import { comfyWidgetName } from '../graph/ComfyNodeWidgets.js';
import { comfyWidgetOptions } from '../graph/ComfyWidgetOptions.js';
import { comfyStoredFieldAddress } from '../graph/ComfyStoredFieldAddress.js';
import { notifyComfyWidgetValue } from '../graph/ComfyWidgetChange.js';
import {
  comfyNodeStateLookup,
  detachedComfyNodeState,
  registeredComfyNodeState,
  type ComfyNodeStateLookup,
} from './ComfyNodeStateStore.js';
import type { ComfyVueRenderRuntime } from './ComfyRuntimeFunctions.js';
import { findComfyVueAppContext, uniqueMountedBinding } from './ComfyVueTree.js';

/** One field owned by `node` under `name`, shown on the card as `targetName`. */
export interface ForwardedField {
  readonly node: ComfyNode;
  readonly name: string;
  readonly targetName: string;
  /**
   * The widget of a field the card presents without it being one of the node's graph fields.
   * It is stored under the node, and drawn from that stored state alone.
   */
  readonly presentation?: ComfyWidget;
}

/** Mark the element that holds one forwarded field with the name it is shown under. */
export const FORWARDED_FIELD_ATTRIBUTE = 'data-sc-forwarded-field';

interface FieldValueStore {
  current(): boolean;
  ids(rootGraphId: unknown, nodeId: unknown): readonly unknown[];
  name(id: unknown): unknown;
  /** Follow every value Comfy's own controls commit to the store. */
  onSet(prepare: (id: unknown, value: unknown) => (() => void) | null): () => void;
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
  const current = () =>
    mountedComfyStore(vueMountById(document), 'widgetValue') === store &&
    store.getNodeWidgetIds === ids &&
    store.getWidget === widget;
  return {
    current,
    ids: (rootGraphId, nodeId) => {
      const found: unknown = Reflect.apply(ids, store, [rootGraphId, nodeId]);
      return Array.isArray(found) ? found : [];
    },
    name: (id) => {
      const state: unknown = Reflect.apply(widget, store, [id]);
      return isRecord(state) ? state.name : undefined;
    },
    onSet: (prepare) => {
      const follow: unknown = store.$onAction;
      if (typeof follow !== 'function') return () => undefined;
      const stop: unknown = Reflect.apply(follow, store, [
        (context: unknown) => {
          if (!isRecord(context) || context.name !== 'setValue') return;
          const after: unknown = context.after;
          const values: unknown = context.args;
          if (typeof after !== 'function' || !Array.isArray(values)) return;
          if (!current()) return;
          const commit = prepare(values[0], values[1]);
          if (commit)
            Reflect.apply(after, context, [
              () => {
                if (current()) commit();
              },
            ]);
        },
      ]);
      return typeof stop === 'function'
        ? () => void Reflect.apply(stop, store, [])
        : () => undefined;
    },
  };
}

/** The stored id of a presentation field, which its widget states and the store confirms. */
function comfyOwnFieldId(store: FieldValueStore, widget: ComfyWidget): unknown {
  const id = comfyStoredFieldAddress(widget);
  return id !== null && store.name(id) === comfyWidgetName(widget) ? id : undefined;
}

/** Find the stored id of one named field of a node in its root workflow. */
export function comfyStoredFieldId(store: FieldValueStore, node: ComfyNode, name: string): unknown {
  const graph = comfyNodeGraph(node);
  if (!graph) return undefined;
  const root: unknown = Reflect.get(graph, 'rootGraph');
  const rootGraphId = isRecord(root) ? comfyGraphId(root) : comfyGraphId(graph);
  const ids = new Set(
    store.ids(rootGraphId, comfyNodeId(node)).filter((id) => store.name(id) === name),
  );
  return ids.size === 1 ? [...ids][0] : undefined;
}

/** The element that holds a card's forwarded field lists. */
const FORWARDED_LISTS_CLASS = 'sugarcubes-forwarded-fields';

/**
 * The render trees that draw a card's fields: the card's own and, on a Comfy that draws forwarded
 * fields in lists of their own, the tree of those lists.
 */
export function comfyCardFieldTrees(root: HTMLElement, card: unknown): readonly unknown[] {
  const forwarded = [...root.querySelectorAll<HTMLElement>(`.${FORWARDED_LISTS_CLASS}`)].find(
    (lists) => lists.closest(COMFY_NODE_CARD) === root,
  );
  return forwarded ? [card, mountedVueTree(forwarded)] : [card];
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
  readonly widget?: ComfyWidget;
  /** A presentation widget's options, which Comfy does not watch; a change draws its list again. */
  readonly signature: string;
}

/** Keep one mounted set of forwarded field lists on a projected card. */
export class ComfyForwardedFieldLists {
  readonly #host: HTMLElement;
  readonly #lookup: ComfyNodeStateLookup | null;
  readonly #store: FieldValueStore | null;
  #shown: readonly ShownField[] = [];
  #root: (() => unknown) | null = null;
  #definition: UnknownRecord | null = null;
  #revision = 0;
  #labels: HostSurfaceObserver | null = null;
  #commits: (() => void) | null = null;
  #replaced = new Set<HTMLElement>();

  /** Bind the lists to the card's document, Vue renderer and application context. */
  constructor(
    document: Document,
    private readonly vue: ComfyVueRenderRuntime,
    private readonly appContext: UnknownRecord,
  ) {
    this.#host = document.createElement('div');
    this.#host.className = FORWARDED_LISTS_CLASS;
    this.#lookup = comfyNodeStateLookup(document);
    this.#store = comfyFieldValueStore(document);
  }

  /** Whether this Comfy draws fields from stored ids, so forwarded fields need their own lists. */
  get applies(): boolean {
    return !!this.#lookup?.current() && !!this.#store?.current();
  }

  /**
   * Show exactly these forwarded fields after the card's own, or none.
   *
   * A card refreshes often, and redrawing a field discards text typed into it but not yet
   * committed, so the lists are drawn again only when the fields they show change.
   */
  reconcile(
    target: HTMLElement,
    fields: readonly ForwardedField[],
    leading = false,
    hiddenOwn: readonly string[] = [],
  ): void {
    const lookup = this.#lookup,
      store = this.#store;
    if (
      target.ownerDocument !== this.#host.ownerDocument ||
      !lookup?.current() ||
      !store?.current()
    )
      return this.dispose();
    const component = fields.length ? mountedForwardedList(target, this.appContext) : null;
    if (fields.length && !component) return this.dispose();
    if (this.#definition && this.#definition !== component) this.dispose();
    const shown = component
      ? fields.flatMap((field): ShownField[] => {
          const registered = registeredComfyNodeState(lookup, field.node);
          const widget = field.presentation;
          const id = widget
            ? comfyOwnFieldId(store, widget)
            : comfyStoredFieldId(store, field.node, field.name);
          if (!registered || id === undefined) return [];
          const state = widget ? detachedComfyNodeState(registered) : registered;
          const signature = widget ? JSON.stringify(comfyWidgetOptions(widget)) : '';
          const kept = this.#shown.find(
            (entry) =>
              entry.targetName === field.targetName &&
              entry.state === state &&
              entry.ids[0] === id &&
              entry.signature === signature,
          );
          return [
            kept ?? {
              targetName: field.targetName,
              name: field.name,
              state,
              ids: [id],
              signature,
              ...(widget ? { widget } : {}),
            },
          ];
        })
      : [];
    // The card's own list, not the list of a forwarded field drawn before it.
    const own =
      [...target.querySelectorAll<HTMLElement>(COMFY_CARD_FIELDS.list)].find(
        (list) => !this.#host.contains(list),
      ) ?? null;
    if (own) this.#replace(own, [...shown.map((field) => field.targetName), ...hiddenOwn]);
    if (!component || !shown.length) {
      this.#shown = [];
      this.#unmount();
      return;
    }
    if (own) {
      // Forwarded fields that come first on the node come first on the card.
      if (leading) {
        if (own.previousElementSibling !== this.#host) own.before(this.#host);
      } else if (own.nextElementSibling !== this.#host) own.after(this.#host);
    } else if (!this.#host.isConnected) {
      (target.firstElementChild ?? target).append(this.#host);
    }
    if (shown.some((field) => field.widget))
      this.#commits ??= store.onSet((id, value) => {
        const matches = this.#shown.filter((entry) => entry.widget && entry.ids[0] === id);
        const [field] = matches;
        if (matches.length !== 1 || !field?.widget) return null;
        const widget = field.widget;
        return () => {
          if (
            this.#host.isConnected &&
            this.applies &&
            this.#shown.includes(field) &&
            comfyOwnFieldId(store, widget) === id
          )
            notifyComfyWidgetValue(widget, () => value);
        };
      });
    this.#labels ??= this.#observeLabels();
    const unchanged =
      this.#root !== null &&
      shown.length === this.#shown.length &&
      shown.every((entry, index) => entry === this.#shown[index]);
    this.#shown = shown;
    if (unchanged) return;
    this.#definition = component;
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
    this.#unmount();
    for (const row of this.#replaced) row.removeAttribute(FORWARDED_REPLACED_ATTRIBUTE);
    this.#replaced.clear();
  }

  /** Take the lists down; the marks on the card's own rows stay for as long as the card does. */
  #unmount(): void {
    this.#labels?.disconnect();
    this.#labels = null;
    this.#commits?.();
    this.#commits = null;
    if (this.#root) this.vue.render(null, this.#host);
    this.#root = null;
    this.#definition = null;
    this.#host.remove();
  }

  /**
   * Mark the rows of the card's own list that the card does not show there: fields a forwarded
   * list stands in for, and fields the card's policy leaves out.
   */
  #replace(own: HTMLElement, hidden: readonly string[]): void {
    const names = new Set(hidden);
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
  #observeLabels(): HostSurfaceObserver {
    return new HostSurfaceObserver(this.#host, COMFY_CARD_FIELDS.label, () => this.#label(), {
      content: true,
      characterData: true,
    });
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

/** Resolve one installed explicit-id list, preferring this card's private render container. */
function mountedForwardedList(target: HTMLElement, context: UnknownRecord): UnknownRecord | null {
  const select = (type: UnknownRecord, instance: UnknownRecord, element: HTMLElement) => {
    const props = type.props;
    return isRecord(props) &&
      Object.hasOwn(props, 'widgetIds') &&
      Object.hasOwn(props, 'nodeData') &&
      isRecord(instance.props) &&
      isRecord(instance.props.nodeData) &&
      element.matches(COMFY_CARD_FIELDS.list)
      ? type
      : null;
  };
  const local = uniqueMountedBinding(target, context, comfyVueComponent.nodeWidgets, select);
  if (local !== undefined) return local;
  const root = vueMountById(target.ownerDocument);
  const app = root && findComfyVueAppContext(root);
  if (!root || !app) return null;
  return uniqueMountedBinding(root, app, comfyVueComponent.nodeWidgets, select) ?? null;
}
