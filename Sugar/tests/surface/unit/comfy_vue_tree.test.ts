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
/** Characterize native component discovery from Comfy's mounted Vue tree. */

import {
  mountedVueComponent,
  mountedVueProps,
  mountedVueModelWriter,
  mountedVueProxy,
  mountedVuePostWatcher,
} from '../../../frontend/comfyui/ui/surface/ComfyMountedComponent.js';
import { mountedCardNodeData } from '../../../frontend/comfyui/ui/surface/ComfyNodeCardProps.js';
import { describe, expect, test } from '@jest/globals';
import {
  queryVueMount,
  queryVueMounts,
  vueMountById,
} from '../../../frontend/comfyui/ui/core/ComfyVueMount.js';
import { mountedComfyStore } from '../../../frontend/comfyui/ui/core/ComfyPiniaStores.js';

import {
  findVueComponent,
  findComfyVueAppContext,
  findComfyNodeCardProvisions,
  findMountedNodeVNode,
  ComfyNodeVNodeIndex,
  findVueComponents,
  resolveVueElement,
  resolveVueComponentElement,
} from '../../../frontend/comfyui/ui/surface/ComfyVueTree.js';

describe('Comfy Vue tree boundaries', () => {
  test('command discovery alone accepts the alternative mount and a present ID takes precedence', () => {
    const page = document.implementation.createHTMLDocument('');
    const alternative = page.createElement('main');
    alternative.setAttribute('data-v-app', '');
    page.body.append(alternative);
    expect(queryVueMounts(page)).toEqual([alternative]);
    expect(queryVueMount(page)).toBeNull();
    expect(vueMountById(page)).toBeNull();
    const primary = page.createElement('main');
    primary.id = 'vue-app';
    page.body.append(primary);
    expect(queryVueMounts(page)).toEqual([primary, alternative]);
    expect(vueMountById(page)).toBe(primary);
    expect(queryVueMount(page)).toBe(primary);
  });
  test('queue and command stores preserve reactive reads and observe replacement without caching', () => {
    const root = document.createElement('div');
    const stores = new Map<string, object>();
    const reads: string[] = [];
    const globals = {
      get $pinia() {
        reads.push('pinia');
        return { _s: stores };
      },
    };
    const config = {
      get globalProperties() {
        reads.push('globals');
        return globals;
      },
    };
    Object.assign(root, {
      __vue_app__: {
        get config() {
          reads.push('config');
          return config;
        },
      },
    });
    expect(mountedComfyStore(root, 'command')).toBeUndefined();
    expect(reads.splice(0)).toEqual(['config', 'config', 'globals', 'globals', 'pinia', 'pinia']);
    const queue = {};
    stores.set('queue', queue);
    expect(mountedComfyStore(root, 'queue')).toBe(queue);
    expect(reads).toEqual(['config', 'globals', 'pinia']);
    Object.assign(root, { __vue_app__: {} });
    expect(mountedComfyStore(root, 'queue')).toBeNull();
  });
  test('widget targeting prefers the mounted subtree and falls back to the native VNode element', () => {
    const mounted = document.createElement('input');
    const direct = document.createElement('textarea');
    expect(resolveVueElement({ component: { subTree: { el: mounted } }, el: direct })).toBe(
      mounted,
    );
    expect(
      resolveVueElement({
        component: { subTree: { el: document.createTextNode('') } },
        el: direct,
      }),
    ).toBe(direct);
    expect(resolveVueElement({ component: {}, el: {} })).toBeNull();
    expect(resolveVueComponentElement({ component: {}, el: direct })).toBeNull();
    expect(
      resolveVueComponentElement({ component: { subTree: { el: mounted } }, el: direct }),
    ).toBe(mounted);
  });
  test('a component whose root is a fragment resolves to the first element of that fragment', () => {
    // Comfy 1.61 roots its number field in a tooltip, whose slot output is a fragment.
    const row = document.createElement('div');
    const start = document.createTextNode('');
    const comment = document.createComment('v-if');
    const field = document.createElement('div');
    const portal = document.createComment('teleport');
    const end = document.createTextNode('');
    row.append(start, comment, field, portal, end);
    const fragment = { el: start, anchor: end };
    const tooltip = { el: start, component: { subTree: fragment } };
    const input = { el: start, component: { subTree: tooltip } };
    expect(resolveVueComponentElement(input)).toBe(field);
    expect(resolveVueElement(input)).toBe(field);
    const empty = document.createElement('div');
    const lone = document.createTextNode('');
    const close = document.createTextNode('');
    empty.append(lone, document.createComment('v-if'), close);
    expect(
      resolveVueElement({ el: lone, component: { subTree: { el: lone, anchor: close } } }),
    ).toBeNull();
  });
  test('development ancestry selects the nearest native node and terminates on a component cycle', () => {
    const root = document.createElement('div');
    const vnode = { type: { name: 'LGraphNode' } };
    const nested = { vnode: { type: { name: 'WidgetInput' } }, parent: { vnode } };
    Object.assign(root, { __vueParentComponent: nested });
    expect(findMountedNodeVNode(root)).toBe(vnode);
    Object.assign(nested, { parent: nested });
    expect(findMountedNodeVNode(root)).toBeNull();
    expect(findMountedNodeVNode(document.createElement('div'))).toBeNull();
  });
  test('stops singular discovery at the first match and batches component types in one walk', () => {
    let visits = 0;
    const tail = {
      get type() {
        visits += 1;
        return { __name: 'WidgetTextarea' };
      },
    };
    const first = { type: { __name: 'WidgetSelect' } };
    const tree = { children: [tail, first] };
    expect(findVueComponent(tree, 'WidgetSelect')).toBe(first);
    expect(visits).toBe(0);
    expect(findVueComponents(tree, ['WidgetSelect', 'WidgetTextarea'])).toEqual([first, tail]);
    expect(visits).toBe(1);
  });
  test('discovers native VNodes for annotations independently of the application context', () => {
    const component = { __name: 'LGraphNode', setup: () => undefined };
    const appContext = { provides: { pinia: 'real-store' } };
    const root = document.createElement('div') as HTMLDivElement & {
      __vue_app__?: unknown;
      _vnode?: unknown;
    };
    root.__vue_app__ = { _context: appContext };
    root._vnode = {
      component: {
        subTree: {
          children: [
            {
              component: {
                subTree: {
                  type: component,
                  props: { nodeData: { id: 'node-1' } },
                },
              },
            },
          ],
        },
      },
    };

    expect(findVueComponent(root._vnode, 'LGraphNode')?.type).toBe(component);
    expect(findComfyVueAppContext(root)).toBe(appContext);
  });

  test('returns null until Nodes 2.0 has mounted a native node component', () => {
    const root = document.createElement('div') as HTMLDivElement & {
      __vue_app__?: unknown;
      _vnode?: unknown;
    };
    root.__vue_app__ = { _context: {} };
    root._vnode = { type: { __name: 'GraphView' } };

    expect(findVueComponent(root._vnode, 'LGraphNode')).toBeNull();
    expect(findComfyVueAppContext(root)).toEqual({});
  });
});

test('tree selection preserves getter order when the compiled name changes between reads', () => {
  const reads: string[] = [];
  const vnode = {
    type: {
      get __name() {
        reads.push('compiled');
        return reads.length === 1 ? 'WidgetSelect' : 'NewName';
      },
      get name() {
        reads.push('public');
        return 'WidgetInputText';
      },
    },
  };
  expect(findVueComponent(vnode, 'WidgetInputText')).toBe(vnode);
  expect(reads).toEqual(['compiled', 'compiled', 'public', 'public']);
});

test('mounted Vue field bindings retain native receivers, getter order and watcher cleanup', () => {
  const events: unknown[] = [];
  const first = {};
  const native = {
    emit(this: unknown, name: string, value: unknown) {
      events.push([this === native, name, value]);
      return value;
    },
  };
  let reads = 0;
  const vnode = {
    get component() {
      return ++reads === 1 ? first : native;
    },
  };
  const instance = mountedVueComponent(vnode);
  expect(instance).toBe(native);
  expect(reads).toBe(2);
  expect(mountedVueComponent({}, null)).toBeNull();
  expect(mountedVueComponent({ component: false })).not.toBe(mountedVueComponent({}));
  const props = { nodeData: Object.assign([], { type: 'Native' }) };
  let propsReads = 0;
  expect(
    mountedVueProps({
      get props() {
        return ++propsReads === 1 ? [] : props;
      },
    }),
  ).toBe(props);
  expect(mountedCardNodeData(props)).toBe(props.nodeData);
  let dataReads = 0;
  expect(
    mountedCardNodeData({
      get nodeData() {
        return ++dataReads === 1 ? props.nodeData : null;
      },
    }),
  ).toBeNull();
  expect(mountedCardNodeData({ nodeData: 0 })).not.toBe(mountedCardNodeData({}));
  const write = mountedVueModelWriter(instance);
  Object.defineProperty(native, 'emit', { value: null });
  expect(mountedVueModelWriter(instance)).toBeNull();
  expect(write?.('')).toBe('');
  const read = () => 9;
  const changed = () => undefined;
  const proxy = {
    $watch(this: unknown, source: unknown, listener: unknown, options: unknown) {
      events.push([this === proxy, source === read, listener === changed, options]);
      return function (this: unknown) {
        events.push(this);
      };
    },
  };
  let proxyReads = 0;
  const source = {
    get proxy() {
      return ++proxyReads === 1 ? [] : proxy;
    },
  };
  const captured = mountedVueProxy(source);
  expect(captured).toBe(proxy);
  const subscribe = mountedVuePostWatcher(captured);
  Object.defineProperty(proxy, '$watch', { value: null });
  expect(mountedVuePostWatcher(captured)).toBeNull();
  const stop = subscribe?.(read, changed, 'invalid');
  stop?.();
  expect(events).toEqual([
    [true, 'update:modelValue', ''],
    [true, true, true, { flush: 'post' }],
    undefined,
  ]);
  expect(() =>
    mountedVuePostWatcher({ $watch: () => 0 })?.(read, changed, 'invalid numeric disposer'),
  ).toThrow(new TypeError('invalid numeric disposer'));
});

test('card provisions require one live provider among what holds the canvas', () => {
  const context = {};
  const root = document.createElement('div');
  const el = document.createElement('div');
  el.innerHTML = '<canvas id="graph-canvas"></canvas>';
  root.append(el);
  function makeCanvas() {
    const type = { __name: 'GraphCanvas' };
    const component = {
      appContext: context,
      type,
      subTree: { el },
      provides: {},
      isMounted: true,
      isUnmounted: false,
    };
    const node = { type, component };
    Object.assign(component, { vnode: node });
    return node;
  }
  const canvas = makeCanvas();
  const tree = { children: [canvas, canvas] };
  Object.assign(root, { __vue_app__: { _context: context }, _vnode: tree });
  expect(findComfyNodeCardProvisions(root)).toBe(canvas.component.provides);
  tree.children.unshift(makeCanvas());
  expect(findComfyNodeCardProvisions(root)).toBeNull();
  tree.children.shift();
  canvas.component.appContext = {};
  expect(findComfyNodeCardProvisions(root)).toBeNull();
  canvas.component.appContext = context;
  Object.assign(root, { _vnode: tree });
  el.replaceChildren();
  expect(findComfyNodeCardProvisions(root)).toBeNull();
});

test('card provisions are found beside any number of open toasts, which are not walked', () => {
  const context = {};
  const root = document.createElement('div');
  const page = document.createElement('div');
  page.innerHTML = '<canvas id="graph-canvas"></canvas>';
  root.append(page);
  const type = { __name: 'GraphCanvas' };
  const component = {
    appContext: context,
    type,
    subTree: { el: page },
    provides: {},
    isMounted: true,
    isUnmounted: false,
  };
  const canvas = { type, component, el: page };
  Object.assign(component, { vnode: canvas });
  let walked = 0;
  const toasts = Array.from({ length: 700 }, () => ({
    el: document.createElement('li'),
    get children() {
      walked += 1;
      return Array.from({ length: 50 }, () => ({}));
    },
  }));
  const fragment = { el: document.createTextNode(''), children: toasts };
  Object.assign(root, {
    __vue_app__: { _context: context },
    _vnode: { el: root, children: [canvas, fragment] },
  });
  expect(findComfyNodeCardProvisions(root)).toBe(component.provides);
  expect(walked).toBe(0);
});

test('the node index refuses different component instances claiming the same card', () => {
  const root = document.createElement('div');
  const app = document.createElement('div');
  app.id = 'vue-app';
  document.body.append(app);
  try {
    app.append(root);
    const type = { __name: 'LGraphNode' };
    const first = { type, component: { subTree: { el: root } } };
    const second = { type, component: { subTree: { el: root } } };
    const tree = { children: [first, second, first] };
    Object.assign(app, { _vnode: tree });
    expect(new ComfyNodeVNodeIndex().resolve(root)).toBeNull();
    tree.children.splice(1, 1);
    expect(new ComfyNodeVNodeIndex().resolve(root)).toBe(first);
  } finally {
    app.remove();
  }
});
