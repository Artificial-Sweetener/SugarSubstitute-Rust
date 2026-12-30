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
/** Characterize runtime asset discovery for native Nodes 2.0 embedding. */

import { describe, expect, jest, test } from '@jest/globals';

import {
  buildNativeNodeComponentModule,
  buildPrivateNodeDataModule,
  discoverComfyNodes2RuntimeAssets,
  discoverComfySettingsRuntimeAssets,
  loadComfyVueRenderRuntime,
  loadComfyVueRuntime,
  loadComfyNativeSlotLayoutSync,
  loadComfyNativeNodeComponent,
} from '../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js';
import {
  loadComfySettingsSelectComponent,
  loadComfySettingsTagEntryComponents,
} from '../../../frontend/comfyui/ui/surface/ComfySettingsComponents.js';
import { NativeRendererCompatibilityError } from '../../../frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.js';

const PRIME_SOURCE =
  'const select={name:"Select",extends:A,render:r},autoComplete={name:"AutoComplete",extends:B,render:r};export{select,autoComplete};';
/** Comfy 1.57 keeps a PrimeVue bundle without a select or an auto-complete. */
const PRIME_REMAINDER =
  'const badge={name:"Badge",extends:A,render:r},button={name:"Button",extends:B,render:r};export{badge,button};';
const primeSelectShape = {
  render() {},
  extends: { name: 'BaseSelect', props: { options: Array } },
};
const selectShape = {
  setup() {},
  props: { options: {}, modelValue: {} },
  emits: ['update:modelValue'],
};
const roleModule = (...roles: string[]) => {
  const names = roles.map((v) => v.split('=')[0]);
  const declared = roles
    .map((row) => {
      const [ref, role] = row.split('=');
      return `const ${ref}=d({__name:"${role}",props:{}});`;
    })
    .join('');
  return (
    'import{defineComponent as d}from"./vendor-vue-core-settings.js";' +
    declared +
    'export{' +
    names.join(',') +
    '};'
  );
};
const VUE_SOURCE = 'export{render,h,defineComponent};';
const VUE_ALIASES = 'export{render as a,h as b,defineComponent as c};';
function defineComponent(_options: unknown, _extra: unknown): void {}

describe('Comfy runtime module discovery', () => {
  test('prioritizes vendor hints without accepting incomplete or differently cased runtime names', async () => {
    document.head.replaceChildren();
    const script = document.createElement('script');
    script.type = 'module';
    script.src = 'http://127.0.0.1:8188/assets/index-fixture.js';
    document.head.append(script);
    const names = [
      'ordinary.js',
      'a-vendor-primevue-wrong.js',
      'VENDOR-VUE-CORE-wrong.js',
      'vendor-vue-core-.js',
      'vendor-vue-core-pass.js?rev=7',
      'vendor-primevue-pass.js',
    ];
    const requests: string[] = [];
    const result = await discoverComfySettingsRuntimeAssets(document, async (url) => {
      requests.push(url);
      return url === script.src ? names.map((name) => JSON.stringify('./' + name)).join(',') : '';
    });
    expect(result.vueRuntime).toBe(new URL('./vendor-vue-core-pass.js?rev=7', script.src).href);
    expect(result.primeVueRuntime).toBe(new URL('./vendor-primevue-pass.js', script.src).href);
    expect(requests).toContain(new URL('./a-vendor-primevue-wrong.js', script.src).href);
    expect(requests).not.toContain(new URL('./ordinary.js', script.src).href);
  });

  test('loads only the native slot capability and fails when its exported function is unavailable', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-current.js';
    document.head.append(entry);
    const slotUrl = 'http://127.0.0.1:8188/assets/settingStore-current.js';
    const sources = new Map([
      [entry.src, 'import "./settingStore-current.js"; import("./GraphView-current.js");'],
      [
        slotUrl,
        'function requestSlotLayoutSyncForAllNodes(){for(const n of store.getNodeIds())scheduleSlotLayoutSync(n)}export{requestSlotLayoutSyncForAllNodes as nativeSync};',
      ],
      ['http://127.0.0.1:8188/assets/GraphView-current.js', 'export const graph = true;'],
    ]);
    const synchronize = jest.fn();
    const importModule = jest.fn(
      async (_url: string): Promise<Record<string, unknown>> => ({
        nativeSync: function requestSlotLayoutSyncForAllNodes(): void {
          synchronize();
        },
      }),
    );
    const sync = await loadComfyNativeSlotLayoutSync(
      document,
      moduleFetcher(sources),
      importModule,
    );
    sync();
    expect(synchronize).toHaveBeenCalledTimes(1);
    expect(importModule.mock.calls).toEqual([[slotUrl]]);
    importModule.mockResolvedValue({});
    await expect(
      loadComfyNativeSlotLayoutSync(document, moduleFetcher(sources), importModule),
    ).rejects.toBeInstanceOf(NativeRendererCompatibilityError);
  });
  test('resolves the legacy direct-entry Nodes 2 runtime layout', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-current.js';
    document.head.append(entry);
    const sources = new Map([
      [
        entry.src,
        [
          'import "./vendor-vue-core-current.js";',
          'import { x } from "./dialogService-current.js";',
          'const view = () => import("./GraphView-current.js");',
        ].join('\n'),
      ],
      ['http://127.0.0.1:8188/assets/vendor-vue-core-current.js', VUE_SOURCE],
      [
        'http://127.0.0.1:8188/assets/dialogService-current.js',
        'function extractVueNodeData(e){return {id:e.id,widgets:e.widgets,graph:e.graph}}function requestSlotLayoutSyncForAllNodes(){for(const n of store.getNodeIds())scheduleSlotLayoutSync(n)}export{extractVueNodeData,requestSlotLayoutSyncForAllNodes};',
      ],
      [
        'http://127.0.0.1:8188/assets/GraphView-current.js',
        'var Native=defineComponent({__name:`LGraphNode`,props:{nodeData:{}},setup(){}});',
      ],
    ]);
    const fetchText = moduleFetcher(sources);

    await expect(discoverComfyNodes2RuntimeAssets(document, fetchText)).resolves.toEqual({
      entry: 'http://127.0.0.1:8188/assets/index-current.js',
      vueRuntime: 'http://127.0.0.1:8188/assets/vendor-vue-core-current.js',
      nodeDataRuntime: 'http://127.0.0.1:8188/assets/dialogService-current.js',
      slotLayoutRuntime: 'http://127.0.0.1:8188/assets/dialogService-current.js',
      graphView: 'http://127.0.0.1:8188/assets/GraphView-current.js',
    });
  });

  test('resolves the current entry-to-main Nodes 2 runtime layout by capability', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-next.js';
    document.head.append(entry);
    const sources = new Map([
      [
        entry.src,
        [
          'const deps=["./main-next.js","./settingStore-next.js","./vendor-vue-core-next.js"];',
          'await import("./main-next.js");',
        ].join('\n'),
      ],
      [
        'http://127.0.0.1:8188/assets/main-next.js',
        'const graph = () => import("./GraphView-next.js");',
      ],
      [
        'http://127.0.0.1:8188/assets/settingStore-next.js',
        'export{internalA as extractVueNodeData,internalB as requestSlotLayoutSyncForAllNodes};',
      ],
      ['http://127.0.0.1:8188/assets/vendor-vue-core-next.js', VUE_SOURCE],
      [
        'http://127.0.0.1:8188/assets/GraphView-next.js',
        'const Native=defineComponent({__name:"LGraphNode",props:{nodeData:{}},setup(){}});',
      ],
    ]);

    await expect(
      discoverComfyNodes2RuntimeAssets(document, moduleFetcher(sources)),
    ).resolves.toEqual({
      entry: 'http://127.0.0.1:8188/assets/index-next.js',
      vueRuntime: 'http://127.0.0.1:8188/assets/vendor-vue-core-next.js',
      nodeDataRuntime: 'http://127.0.0.1:8188/assets/settingStore-next.js',
      slotLayoutRuntime: 'http://127.0.0.1:8188/assets/settingStore-next.js',
      graphView: 'http://127.0.0.1:8188/assets/GraphView-next.js',
    });
  });

  test('prioritizes semantic modules when the entry advertises more chunks than the fetch bound', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-wide.js';
    document.head.append(entry);
    const decoyReferences = Array.from(
      { length: 160 },
      (_value, index) => `"./feature-${index}.js"`,
    );
    const sources = new Map([
      [
        entry.src,
        `const deps=[${[
          ...decoyReferences,
          '"./main-wide.js"',
          '"./settingStore-wide.js"',
          '"./vendor-vue-core-wide.js"',
        ].join(',')}];`,
      ],
      ['http://127.0.0.1:8188/assets/main-wide.js', 'import("./GraphView-wide.js");'],
      [
        'http://127.0.0.1:8188/assets/settingStore-wide.js',
        'function extractVueNodeData(e){return {id:e.id,widgets:e.widgets,graph:e.graph}}function requestSlotLayoutSyncForAllNodes(){for(const n of store.getNodeIds())scheduleSlotLayoutSync(n)}export{extractVueNodeData,requestSlotLayoutSyncForAllNodes};',
      ],
      ['http://127.0.0.1:8188/assets/vendor-vue-core-wide.js', VUE_SOURCE],
      [
        'http://127.0.0.1:8188/assets/GraphView-wide.js',
        'const Native=defineComponent({__name:"LGraphNode",props:{nodeData:{}},setup(){}});',
      ],
    ]);

    await expect(
      discoverComfyNodes2RuntimeAssets(document, moduleFetcher(sources)),
    ).resolves.toEqual({
      entry: entry.src,
      vueRuntime: 'http://127.0.0.1:8188/assets/vendor-vue-core-wide.js',
      nodeDataRuntime: 'http://127.0.0.1:8188/assets/settingStore-wide.js',
      slotLayoutRuntime: 'http://127.0.0.1:8188/assets/settingStore-wide.js',
      graphView: 'http://127.0.0.1:8188/assets/GraphView-wide.js',
    });
  });

  test('discovers Settings assets without requiring Nodes 2 renderer modules', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-settings.js';
    document.head.append(entry);
    const sources = new Map([
      [entry.src, 'const deps=["./vendor-vue-core-settings.js","./vendor-primevue-settings.js"];'],
      ['http://127.0.0.1:8188/assets/vendor-vue-core-settings.js', VUE_SOURCE],
      ['http://127.0.0.1:8188/assets/vendor-primevue-settings.js', PRIME_SOURCE],
    ]);

    await expect(
      discoverComfySettingsRuntimeAssets(document, moduleFetcher(sources)),
    ).resolves.toEqual({
      entry: 'http://127.0.0.1:8188/assets/index-settings.js',
      vueRuntime: 'http://127.0.0.1:8188/assets/vendor-vue-core-settings.js',
      primeVueRuntime: 'http://127.0.0.1:8188/assets/vendor-primevue-settings.js',
    });
  });

  test('exports the exact native component from its installed GraphView chunk', () => {
    const source = [
      'import{h as a}from"./vendor-vue-core-current.js";',
      'const load=()=>import("./lazy-current.js");',
      'async function importModule(e){return await import(e)}',
      'const icon=new URL("./icons/node.svg?color=1",import.meta.url);',
      'var Native=a({__name:`LGraphNode`,props:{nodeData:{}},setup(){}}),Graph=a({__name:`GraphCanvas`});',
      'export{Graph as default};',
    ].join('');

    const transformed = buildNativeNodeComponentModule(
      source,
      'http://127.0.0.1:8188/assets/GraphView-current.js',
    );

    expect(transformed).toContain('from"http://127.0.0.1:8188/assets/vendor-vue-core-current.js"');
    expect(transformed).not.toContain('import(e)');
    expect(transformed).toContain('import("http://127.0.0.1:8188/assets/lazy-current.js")');
    expect(transformed).toContain('new URL("http://127.0.0.1:8188/assets/icons/node.svg?color=1")');
    expect(transformed).toContain('export{Native as sugarcubesNativeNodeComponent};');
  });

  test('exports retained private node data from the installed floor GraphView chunk', () => {
    const transformed = buildPrivateNodeDataModule(
      'import{h as a}from"./vendor-vue-core-floor.js";function extractVueNodeData(e){return{id:e.id}}',
      'http://127.0.0.1:8188/assets/GraphView-floor.js',
    );

    expect(transformed).toContain('from"http://127.0.0.1:8188/assets/vendor-vue-core-floor.js"');
    expect(transformed).toContain('export{extractVueNodeData as sugarcubesExtractVueNodeData};');
  });

  test('discovers floor renderer capabilities without a global slot-layout coordinator', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-floor.js';
    document.head.append(entry);
    const sources = new Map([
      [entry.src, 'const deps=["./vendor-vue-core-floor.js","./GraphView-floor.js"];'],
      ['http://127.0.0.1:8188/assets/vendor-vue-core-floor.js', VUE_SOURCE],
      [
        'http://127.0.0.1:8188/assets/GraphView-floor.js',
        'import{defineComponent}from"./vendor-vue-core-floor.js";function extractVueNodeData(e){return {id:e.id,widgets:e.widgets,graph:e.graph}}const Native=defineComponent({__name:`LGraphNode`,props:{nodeData:{}},setup(){}});export{extractVueNodeData};',
      ],
    ]);

    await expect(
      discoverComfyNodes2RuntimeAssets(document, moduleFetcher(sources)),
    ).resolves.toEqual({
      entry: entry.src,
      vueRuntime: 'http://127.0.0.1:8188/assets/vendor-vue-core-floor.js',
      nodeDataRuntime: 'http://127.0.0.1:8188/assets/GraphView-floor.js',
      slotLayoutRuntime: null,
      graphView: 'http://127.0.0.1:8188/assets/GraphView-floor.js',
    });
  });

  test('fails closed instead of substituting a copied node renderer', () => {
    expect(() =>
      buildNativeNodeComponentModule(
        'export const unrelated = true;',
        'http://127.0.0.1:8188/assets/GraphView-current.js',
      ),
    ).toThrow(NativeRendererCompatibilityError);
  });

  test('competing Settings revisions refuse both orders before importing a control', async () => {
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-fork.js';
    document.head.replaceChildren(entry);
    const load = jest.fn(async () => ({}));
    for (const order of [
      ['one', 'two'],
      ['two', 'one'],
    ]) {
      const fetchText = async (url: string) =>
        url === entry.src
          ? JSON.stringify(
              order
                .map((id) => './SingleSelect-' + id + '.js')
                .concat('./vendor-vue-core-settings.js'),
            )
          : url.includes('vendor-vue-core')
            ? VUE_SOURCE
            : roleModule('t=SingleSelect');
      await expect(loadComfySettingsSelectComponent(document, fetchText, load)).rejects.toThrow(
        /multiple revisions/,
      );
    }
    expect(load).not.toHaveBeenCalled();
  });

  test('loads the same PrimeVue Select and AutoComplete component family used by Settings', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-current.js';
    document.head.append(entry);
    const fetchText = moduleFetcher(
      new Map([
        [entry.src, 'const deps=["./vendor-vue-core-current.js","./vendor-primevue-current.js"];'],
        ['http://127.0.0.1:8188/assets/vendor-vue-core-current.js', VUE_SOURCE],
        ['http://127.0.0.1:8188/assets/vendor-primevue-current.js', PRIME_SOURCE],
      ]),
    );
    const select = { ...primeSelectShape, name: 'Select' };
    const autoComplete = {
      name: 'AutoComplete',
      render() {},
      extends: { name: 'BaseAutoComplete', props: { suggestions: {} } },
    };
    const importModule = jest.fn(async () => ({
      unrelated: { name: 'Button' },
      select,
      autoComplete,
    }));

    await expect(
      loadComfySettingsSelectComponent(document, fetchText, importModule),
    ).resolves.toEqual({ form: 'primeVue', component: select });
    await expect(
      loadComfySettingsTagEntryComponents(document, fetchText, importModule),
    ).resolves.toEqual({ form: 'primeVue', autoComplete });
    expect(importModule).toHaveBeenCalledWith(
      'http://127.0.0.1:8188/assets/vendor-primevue-current.js',
    );
    const publicSelect = {
      ...primeSelectShape,
      name: 'Select',
      get __name(): string {
        throw new Error('compiled name was read after a public match');
      },
    };
    await expect(
      loadComfySettingsSelectComponent(document, fetchText, async () => ({ select: publicSelect })),
    ).resolves.toHaveProperty('component', publicSelect);
    const compiledSelect = { ...primeSelectShape, name: 'Other', __name: 'Select' };
    await expect(
      loadComfySettingsSelectComponent(document, fetchText, async () => ({
        select: compiledSelect,
      })),
    ).resolves.toHaveProperty('component', compiledSelect);
  });

  test("takes PrimeVue's controls where Comfy ships them, though it also ships its own", async () => {
    // Comfy 1.47 draws its Settings with PrimeVue; its own select and tag input sit in a chunk
    // the search reads early.
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-both.js';
    document.head.append(entry);
    const primeUrl = 'http://127.0.0.1:8188/assets/vendor-primevue-both.js';
    const fetchText = moduleFetcher(
      new Map([
        [entry.src, 'const deps=["./settingStore-both.js","./vendor-primevue-both.js"];'],
        [
          'http://127.0.0.1:8188/assets/settingStore-both.js',
          roleModule('s=SingleSelect', 'a=TagsInput', 'i=TagsInputInput'),
        ],
        ['http://127.0.0.1:8188/assets/vendor-vue-core-settings.js', VUE_SOURCE],
        [primeUrl, PRIME_SOURCE],
      ]),
    );
    const select = { ...primeSelectShape, name: 'Select' };
    const autoComplete = {
      name: 'AutoComplete',
      render() {},
      extends: { name: 'BaseAutoComplete', props: { suggestions: {} } },
    };
    const importModule = async (url: string) => {
      expect(url).toBe(primeUrl);
      return { select, autoComplete };
    };
    await expect(
      loadComfySettingsSelectComponent(document, fetchText, importModule),
    ).resolves.toEqual({ form: 'primeVue', component: select });
    await expect(
      loadComfySettingsTagEntryComponents(document, fetchText, importModule),
    ).resolves.toEqual({ form: 'primeVue', autoComplete });
  });

  test('loads the select Comfy defines itself, in either exported form, where PrimeVue has none', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-store.js';
    document.head.append(entry);
    const selectUrl = 'http://127.0.0.1:8188/assets/AppSingleSelect-store.js';
    const sources = new Map([
      [entry.src, 'const deps=["./vendor-primevue-store.js","./GraphView-store.js"];'],
      ['http://127.0.0.1:8188/assets/GraphView-store.js', 'import("./AppSingleSelect-store.js")'],
      ['http://127.0.0.1:8188/assets/vendor-vue-core-settings.js', VUE_SOURCE],
      [selectUrl, roleModule('t=AppSingleSelect', 'inner=SingleSelect')],
      ['http://127.0.0.1:8188/assets/vendor-primevue-store.js', PRIME_REMAINDER],
    ]);
    const fetchText = moduleFetcher(sources);
    const wrapper = { ...selectShape, __name: 'AppSingleSelect' };
    const select = { ...selectShape, __name: 'SingleSelect' };
    await expect(
      loadComfySettingsSelectComponent(document, fetchText, async (url) => {
        expect(url).toBe(selectUrl);
        return { t: wrapper, inner: select };
      }),
    ).resolves.toEqual({ form: 'translatedSingleSelect', component: wrapper });
    sources.set(selectUrl, roleModule('t=SingleSelect'));
    const setup = jest.fn();
    for (const invalid of [
      { t: select, decoy: { ...select } },
      { t: { ...select, setup, props: { modelValue: {} } } },
      { t: { ...select, setup, emits: [] } },
      { decoy: select },
    ])
      await expect(
        loadComfySettingsSelectComponent(document, fetchText, async () => invalid),
      ).rejects.toThrow(NativeRendererCompatibilityError);
    expect(setup).not.toHaveBeenCalled();
    await expect(
      loadComfySettingsSelectComponent(document, fetchText, async () => ({ t: select })),
    ).resolves.toEqual({ form: 'singleSelect', component: select });
    await expect(
      loadComfySettingsSelectComponent(document, fetchText, async () => ({ t: {} })),
    ).rejects.toThrow(NativeRendererCompatibilityError);
  });

  test("loads every part of Comfy's own tag input and fails when one is no longer exported", async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-tags.js';
    document.head.append(entry);
    const fetchText = moduleFetcher(
      new Map([
        [entry.src, 'const deps=["./vendor-primevue-tags.js","./TagEditor-tags.js"];'],
        [
          'http://127.0.0.1:8188/assets/TagEditor-tags.js',
          roleModule(
            'a=TagsInput',
            'i=TagsInputInput',
            'n=TagsInputItem',
            'r=TagsInputItemDelete',
            't=TagsInputItemText',
          ),
        ],
        ['http://127.0.0.1:8188/assets/vendor-vue-core-settings.js', VUE_SOURCE],
        ['http://127.0.0.1:8188/assets/vendor-primevue-tags.js', PRIME_REMAINDER],
      ]),
    );
    const tagProps = { setup() {}, props: { as: {}, asChild: {} } };
    const model = {
      setup() {},
      props: { modelValue: {}, delimiter: {} },
      emits: ['update:modelValue'],
    };
    const parts = {
      a: { ...model, __name: 'TagsInput' },
      i: { setup() {}, props: { placeholder: {}, asChild: {} }, __name: 'TagsInputInput' },
      n: { setup() {}, props: { value: {}, disabled: {} }, __name: 'TagsInputItem' },
      r: { ...tagProps, __name: 'TagsInputItemDelete' },
      t: { ...tagProps, __name: 'TagsInputItemText' },
    };
    await expect(
      loadComfySettingsTagEntryComponents(document, fetchText, async (url) => {
        expect(url).toBe('http://127.0.0.1:8188/assets/TagEditor-tags.js');
        return { ...parts, unrelated: { __name: 'TagRemoveButton' } };
      }),
    ).resolves.toEqual({
      form: 'tagsInput',
      root: parts.a,
      input: parts.i,
      item: parts.n,
      itemDelete: parts.r,
      itemText: parts.t,
    });
    const { r: _removed, ...incomplete } = parts;
    await expect(
      loadComfySettingsTagEntryComponents(document, fetchText, async () => incomplete),
    ).rejects.toThrow('TagsInputItemDelete');
    const editor = { ...model, __name: 'TagEditor' };
    const readEditor = async (url: string) =>
      url.endsWith('/TagEditor-tags.js')
        ? roleModule('a=TagsInput', 'editor=TagEditor', 'i=TagsInputInput')
        : fetchText(url);
    await expect(
      loadComfySettingsTagEntryComponents(document, readEditor, async () => ({
        ...incomplete,
        editor,
      })),
    ).resolves.toEqual({ form: 'tagEditor', editor, input: parts.i });
  });

  test('fails closed instead of substituting a hand-built Settings control', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-current.js';
    document.head.append(entry);
    const fetchText = moduleFetcher(
      new Map([
        [entry.src, 'const deps=["./vendor-vue-core-current.js","./vendor-primevue-current.js"];'],
        ['http://127.0.0.1:8188/assets/vendor-vue-core-current.js', VUE_SOURCE],
        ['http://127.0.0.1:8188/assets/vendor-primevue-current.js', PRIME_SOURCE],
      ]),
    );

    await expect(
      loadComfySettingsSelectComponent(document, fetchText, async () => ({})),
    ).rejects.toThrow(NativeRendererCompatibilityError);
  });

  test('fails closed when the installed runtime no longer exposes the contract', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-next.js';
    document.head.append(entry);

    await expect(
      discoverComfyNodes2RuntimeAssets(document, async () => 'export {};'),
    ).rejects.toThrow(NativeRendererCompatibilityError);
  });

  test('exposes Comfy native slot remeasurement with the other Vue runtime capabilities', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-current.js';
    document.head.append(entry);
    const requestSlotLayoutSync = jest.fn();
    const sources = new Map([
      [
        entry.src,
        'const deps=["./main-current.js","./settingStore-current.js","./vendor-vue-core-current.js"];',
      ],
      [
        'http://127.0.0.1:8188/assets/main-current.js',
        'const graph = () => import("./GraphView-current.js");',
      ],
      [
        'http://127.0.0.1:8188/assets/settingStore-current.js',
        'function extractVueNodeData(e){return {id:e.id,widgets:e.widgets,graph:e.graph}}function requestSlotLayoutSyncForAllNodes(){for(const n of store.getNodeIds())scheduleSlotLayoutSync(n)}export{extractVueNodeData,requestSlotLayoutSyncForAllNodes};',
      ],
      ['http://127.0.0.1:8188/assets/vendor-vue-core-current.js', VUE_SOURCE],
      [
        'http://127.0.0.1:8188/assets/GraphView-current.js',
        'import{defineComponent}from"./vendor-vue-core-current.js";const Native=defineComponent({__name:`LGraphNode`,props:{nodeData:{}},setup(){}});',
      ],
    ]);
    const importModule = jest.fn(async (url: string) => {
      if (url.endsWith('vendor-vue-core-current.js')) {
        return {
          render: function render(): void {},
          defineComponent,
          h: function h(_component: unknown, _props: unknown, _children: unknown): object {
            return {};
          },
        };
      }
      return {
        extractVueNodeData: function extractVueNodeData(_node: unknown): object {
          return {};
        },
        requestSlotLayoutSyncForAllNodes: function requestSlotLayoutSyncForAllNodes(): void {
          requestSlotLayoutSync();
        },
      };
    });

    const runtime = await loadComfyVueRuntime(document, moduleFetcher(sources), importModule);
    runtime.requestSlotLayoutSync();

    expect(requestSlotLayoutSync).toHaveBeenCalledTimes(1);
  });

  test('keeps floor Nodes 2 usable when global slot remeasurement is unavailable', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-floor.js';
    document.head.append(entry);
    const sources = new Map([
      [entry.src, 'const deps=["./vendor-vue-core-floor.js","./GraphView-floor.js"];'],
      ['http://127.0.0.1:8188/assets/vendor-vue-core-floor.js', VUE_SOURCE],
      [
        'http://127.0.0.1:8188/assets/GraphView-floor.js',
        'import{defineComponent}from"./vendor-vue-core-floor.js";function extractVueNodeData(e){return {id:e.id,widgets:e.widgets,graph:e.graph}}const Native=defineComponent({__name:`LGraphNode`,props:{nodeData:{}},setup(){}});export{extractVueNodeData};',
      ],
    ]);
    const importModule = jest.fn(async (url: string) =>
      url.endsWith('vendor-vue-core-floor.js')
        ? {
            render: function render(): void {},
            defineComponent,
            h: function h(_component: unknown, _props: unknown, _children: unknown): object {
              return {};
            },
          }
        : {
            extractVueNodeData: function extractVueNodeData(_node: unknown): object {
              return {};
            },
          },
    );

    const runtime = await loadComfyVueRuntime(document, moduleFetcher(sources), importModule);
    expect(() => runtime.requestSlotLayoutSync()).not.toThrow();
  });

  test.each([
    [
      'component',
      loadComfyVueRenderRuntime,
      'Comfy Vue render capabilities changed; refusing a non-native fallback.',
    ],
    [
      'node',
      loadComfyVueRuntime,
      'Comfy native renderer capabilities changed; refusing a non-native fallback.',
    ],
  ] satisfies Array<[string, typeof loadComfyVueRenderRuntime, string]>)(
    'binds retained Vue function names and preserves the %s loader failure',
    async (_name, load, expectedFailure) => {
      document.head.replaceChildren();
      const entry = document.createElement('script');
      entry.type = 'module';
      entry.src = 'http://127.0.0.1:8188/assets/index-primitives.js';
      document.head.append(entry);
      const fetcher = moduleFetcher(
        new Map([
          [entry.src, 'const deps=["./vendor-vue-core-x.js","./GraphView-x.js"];'],
          ['http://127.0.0.1:8188/assets/vendor-vue-core-x.js', VUE_ALIASES],
          [
            'http://127.0.0.1:8188/assets/GraphView-x.js',
            'import{c as defineComponent}from"./vendor-vue-core-x.js";function extractVueNodeData(e){return {id:e.id,widgets:e.widgets,graph:e.graph}}const Native=defineComponent({__name:"LGraphNode",props:{nodeData:{}},setup(){}});export{extractVueNodeData as x};',
          ],
        ]),
      );
      const nativeRender = jest.fn<(...args: unknown[]) => unknown>().mockReturnValue('ignored');
      const virtualNode = {};
      const nativeH = jest.fn<(...args: unknown[]) => unknown>().mockReturnValue(virtualNode);
      const nodeModule = {
        x: function extractVueNodeData(_node: unknown) {
          return {};
        },
      };
      const vue = {
        c: defineComponent,
        a: function render(...args: unknown[]) {
          return nativeRender(...args);
        },
        b: function h(component: unknown, props: unknown, children?: unknown) {
          return children === undefined
            ? nativeH(component, props)
            : nativeH(component, props, children);
        },
        render: function decoy() {
          throw new Error('selected export key instead of function name');
        },
      };
      const runtime = await load(document, fetcher, async (url) =>
        url.includes('vendor-vue') ? vue : nodeModule,
      );
      const target = document.createElement('div');
      const component = {};
      const props = {};
      expect(runtime.h(component, props)).toBe(virtualNode);
      expect(nativeH.mock.calls[0]?.[0]).toBe(component);
      expect(nativeH.mock.calls[0]?.[1]).toBe(props);
      expect(runtime.render(virtualNode, target)).toBeUndefined();
      expect(nativeRender.mock.calls[0]?.[0]).toBe(virtualNode);
      expect(nativeRender.mock.calls[0]?.[1]).toBe(target);
      const failure = new Error('native render failed');
      nativeRender.mockImplementation(() => {
        throw failure;
      });
      expect(() => runtime.render(null, target)).toThrow(failure);
      await expect(
        load(document, fetcher, async (url) =>
          url.includes('vendor-vue') ? { render: vue.render, b: vue.b } : nodeModule,
        ),
      ).rejects.toThrow(expectedFailure);
    },
  );

  test('rejects a competing graph declaration and untrusted static or dynamic dependencies before evaluation', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'https://host/assets/index-test.js';
    document.head.append(entry);
    const component =
      'import{c as make}from"./vendor-vue-core-nine.js";const graph=make({__name:"LGraphNode",props:{nodeData:{}},setup(){}});';
    const load = jest.fn(async () => ({}));
    for (const source of [
      component + component.replace('const graph', 'const other'),
      component.replace('c as make', 'a as make'),
      component.replace('nodeData', 'otherData'),
      component + 'import "https://peer/assets/wrong.js";',
      component + 'import{n}from"./../extensions/untrusted.js";',
      component + 'export * from "https://elsewhere/f.js";',
      component + 'const action=()=>import(target);',
      component + 'const action=()=>import("./host.js"+suffix);',
      component + 'const action=()=>import/**/("https://elsewhere/f.js");',
      component + 'const task=()=>import("data:text/javascript,wrong");',
    ]) {
      const fetcher = async (url: string) =>
        url === entry.src
          ? 'import "./view-moved.js";import "./vendor-vue-core-nine.js";'
          : url.includes('vendor-vue')
            ? VUE_ALIASES
            : source;
      await expect(loadComfyNativeNodeComponent(document, fetcher, load)).rejects.toThrow();
      expect(load).not.toHaveBeenCalled();
    }
  });

  test('the live export table must agree with the installed graph scheduler', async () => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = 'https://host/assets/index-role.js';
    document.head.replaceChildren(script);
    const called = jest.fn();
    const fetcher = async (url: string) =>
      url === script.src
        ? 'import "./settingStore-new.js";'
        : 'function requestSlotLayoutSyncForAllNodes(){for(const n of store.getNodeIds())scheduleSlotLayoutSync(n)}export{requestSlotLayoutSyncForAllNodes as c};';
    const owner = {
      c: function requestSlotLayoutSyncForAllNodes() {
        called();
      },
    };
    await expect(
      loadComfyNativeSlotLayoutSync(document, fetcher, async () => owner),
    ).resolves.toEqual(expect.any(Function));
    for (const invalid of [
      { a: owner.c },
      {
        ...owner,
        other: function requestSlotLayoutSyncForAllNodes() {
          called();
        },
      },
      {
        c: function requestSlotLayoutSyncForAllNodes(_node: unknown) {
          called();
        },
      },
    ])
      await expect(
        loadComfyNativeSlotLayoutSync(document, fetcher, async () => invalid),
      ).rejects.toThrow(NativeRendererCompatibilityError);
    expect(called).not.toHaveBeenCalled();
  });

  test('refuses competing installed Vue revisions before either import', async () => {
    const script = document.createElement('script');
    script.type = 'module';
    script.src = 'https://host/assets/index-current.js';
    document.head.replaceChildren(script);
    const load = jest.fn(async () => ({}));
    await expect(
      loadComfyVueRenderRuntime(
        document,
        async (url) =>
          url === script.src
            ? 'import "./vendor-vue-core-current.js";import "./vendor-vue-core-peer.js";'
            : VUE_SOURCE,
        load,
      ),
    ).rejects.toThrow(/multiple revisions/);
    expect(load).not.toHaveBeenCalled();
  });

  test('validates linked Vue aliases and refuses duplicate or stale functions without invoking them', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'https://host/assets/index-current.js';
    document.head.append(entry);
    const called = jest.fn();
    const advertised = {
      a: function render() {
        called();
      },
      b: function h(_component: unknown, _props: unknown, _children: unknown) {
        called();
      },
      c: defineComponent,
    };
    const fetcher = async (url: string) =>
      url === entry.src ? 'import "./vendor-vue-core-moved.js";' : VUE_ALIASES;
    for (const invalid of [
      {
        ...advertised,
        d: function render() {
          called();
        },
      },
      {
        ...advertised,
        a: function renamed() {
          called();
        },
      },
      {
        ...advertised,
        b: function h() {
          called();
        },
      },
      { ...advertised, c: undefined },
      { ...advertised, a: advertised.b, b: advertised.a },
    ])
      await expect(
        loadComfyVueRenderRuntime(document, fetcher, async () => invalid),
      ).rejects.toThrow(NativeRendererCompatibilityError);
    const valid = await loadComfyVueRenderRuntime(document, fetcher, async () => ({
      ...advertised,
      d: advertised.a,
    }));
    expect(called).not.toHaveBeenCalled();
    valid.render(null, document.createElement('div'));
    expect(called).toHaveBeenCalledTimes(1);
  });

  test('loads the Vue render runtime without requiring node or Settings capabilities', async () => {
    document.head.replaceChildren();
    const entry = document.createElement('script');
    entry.type = 'module';
    entry.src = 'http://127.0.0.1:8188/assets/index-vue.js';
    document.head.append(entry);
    const render = function render(): void {};
    const h = function h(_component: unknown, _props: unknown, _children: unknown): object {
      return {};
    };
    const runtime = await loadComfyVueRenderRuntime(
      document,
      moduleFetcher(
        new Map([
          [entry.src, 'import "./vendor-vue-core-vue.js";'],
          ['http://127.0.0.1:8188/assets/vendor-vue-core-vue.js', VUE_SOURCE],
        ]),
      ),
      async () => ({ render, h, defineComponent }),
    );

    expect(runtime.render).toBeDefined();
    expect(runtime.h).toBeDefined();
  });
});

/** Return deterministic module text and fail when discovery escapes the fixture graph. */
function moduleFetcher(
  sources: ReadonlyMap<string, string>,
): jest.MockedFunction<(url: string) => Promise<string>> {
  return jest.fn(async (url: string) => {
    const source = sources.get(url);
    if (source === undefined) throw new Error(`Unexpected module request: ${url}`);
    return source;
  });
}
