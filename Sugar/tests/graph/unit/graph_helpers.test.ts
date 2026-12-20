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
import {
  comfyGroupColor,
  comfyGroupFont,
  comfyGroupTitleColor,
  comfyGroupFontSize,
  comfyGroupConstructor,
} from '../../../frontend/comfyui/ui/graph/ComfyGroupAppearance.js';
import {
  comfyWidgetElement,
  isComfyWidgetDisabled,
} from '../../../frontend/comfyui/ui/graph/ComfyWidgetPresentation.js';
import { isComfyCanvasReadOnly } from '../../../frontend/comfyui/ui/graph/ComfyCanvasAccess.js';
import {
  bindComfySelectionRefresh,
  refreshComfySelection,
} from '../../../frontend/comfyui/ui/graph/ComfyCanvasSelectionRefresh.js';
import {
  comfyNodeTitle,
  setComfyNodeTitle,
  restoreComfyNodeTitle,
} from '../../../frontend/comfyui/ui/graph/ComfyNodeTitle.js';
import {
  comfyNodeId,
  comfyNodeIdText,
  hasComfyNodeIdProperty,
  liveNodeIdText,
  optionalComfyNodeId,
  setComfyNodeId,
} from '../../../frontend/comfyui/ui/graph/ComfyNodeIdentity.js';
import { buildSurfaceNodesBySymbol } from '../../../frontend/comfyui/ui/graph/SurfaceNodeResolver.js';
import { describe, expect, test } from '@jest/globals';
import {
  getGraphGroups,
  getGraphNodes,
  graphGroupCollection,
  hasNativeGraphNodes,
  nativeGraphNodes,
  preferredGraphNodes,
  buildLinkIndex,
  collectGraphLinks,
  resolveGraphLink,
  resolveBoundaryLink,
} from '../../../frontend/comfyui/ui/graph/GraphQuery.js';
import {
  getNodeCenter,
  isPointInBounds,
  readGroupBounds,
  readNodeBounds,
  writeGroupBounds,
} from '../../../frontend/comfyui/ui/graph/Bounds.js';
import {
  nativeSubgraphDefinitions,
  registeredSubgraphDefinitions,
} from '../../../frontend/comfyui/ui/graph/ComfySubgraphDefinitions.js';
import { ComfyGraphGeometry } from '../../../frontend/comfyui/ui/overlays/proximity/ComfyGraphGeometry.js';
import { snapshotGroup } from '../../../frontend/comfyui/ui/graph/DirtySnapshotter.js';
import { readWidgetValue, writeWidgetValue } from '../../../frontend/comfyui/ui/graph/Markers.js';
import { coerceVec2, readVector2 } from '../../../frontend/comfyui/ui/graph/VectorUtils.js';
import {
  readCubeMarkerInstanceId,
  updateMarkersForCubeId,
  writeCubeMarkerInstanceId,
} from '../../../frontend/comfyui/ui/graph/CubeMarkers.js';
import { resolveInstanceDisplayName } from '../../../frontend/comfyui/ui/graph/GroupMetadata.js';

describe('graph helpers', () => {
  test('live subgraphs retain their own array identity and can require the native collection', () => {
    const native = [{ id: 7 }];
    const graph = { _nodes: native, nodes: [{ id: 8 }] };
    expect(nativeGraphNodes(graph)).toBe(native);
    expect(hasNativeGraphNodes(graph)).toBe(true);
    expect(preferredGraphNodes(graph)).toBe(native);
    expect(getGraphNodes(graph)).toBe(native);
    const publicOnly = { nodes: graph.nodes };
    expect(hasNativeGraphNodes({ ...publicOnly, _nodes: undefined })).toBe(false);
    expect(preferredGraphNodes(publicOnly)).toBe(graph.nodes);
    const empty = { ...graph, _nodes: [] };
    expect(preferredGraphNodes(empty)).toBe(empty._nodes);
    expect(getGraphNodes(empty)).toBe(empty._nodes);
    const malformed = { ...graph, _nodes: false };
    expect(preferredGraphNodes<unknown>(malformed)).toBe(false);
    expect(getGraphNodes(malformed)).toBe(graph.nodes);
    expect(nativeGraphNodes(null)).toBeUndefined();
  });
  test('widget restoration prefers the public registry while traversal sees the backing map', () => {
    const backing = new Map([[1, 'saved instance']]);
    const exposed = new Map();
    const graph = { _subgraphs: backing, subgraphs: exposed };
    expect(nativeSubgraphDefinitions(graph)).toBe(backing);
    expect(registeredSubgraphDefinitions(graph)).toBe(exposed);
    expect(registeredSubgraphDefinitions({ _subgraphs: backing, subgraphs: {} })).toBeNull();
    expect(registeredSubgraphDefinitions({ _subgraphs: backing, subgraphs: null })).toBe(backing);
    expect(nativeSubgraphDefinitions({ subgraphs: exposed })).toBeNull();
  });

  test('group overlays retain the selected host collection and its validation policy', () => {
    const native: unknown[] = [];
    const publicGroups = [{ id: 10 }];
    expect(getGraphGroups({ _groups: native, groups: publicGroups })).toBe(native);
    expect(getGraphGroups({ _groups: false, groups: publicGroups })).toBe(publicGroups);
    expect(graphGroupCollection({ groups: 'invalid' })).toBe('invalid');
    expect(getGraphGroups({ groups: 'invalid' })).toEqual([]);
  });

  test('group snapshots omit coordinate reads when position is excluded and copy live values when included', () => {
    const reads: string[] = [];
    const group = {
      get pos() {
        reads.push('pos');
        return new Float32Array([12, -4]);
      },
      get size() {
        reads.push('size');
        return [60, 38];
      },
    };
    expect(snapshotGroup(group, false)).toMatchObject({ pos: null, size: null });
    expect(reads).toEqual([]);
    expect(snapshotGroup(group, true)).toMatchObject({ pos: [12, -4], size: [60, 38] });
    expect(reads).toEqual(['pos', 'size']);
  });

  test('raw node identity, card keys and live layout keys retain their distinct native reads', () => {
    let reads = 0;
    const node = {
      get id() {
        return reads++ === 0 ? 0 : 'mounted';
      },
      properties: { sugarcubes_symbol: 'surface' },
    };
    expect(comfyNodeId(node)).toBe(0);
    reads = 0;
    expect(comfyNodeIdText(node)).toBe('0');
    expect(reads).toBe(1);
    reads = 0;
    expect(buildSurfaceNodesBySymbol({ nodes: [node] }, ['mounted'], null).get('surface')).toBe(
      node,
    );
    expect(reads).toBe(2);
    expect(liveNodeIdText(null)).toBe('');
    expect(optionalComfyNodeId(undefined)).toBeUndefined();
    expect(hasComfyNodeIdProperty({})).toBe(false);
    expect(hasComfyNodeIdProperty(Object.create({ id: undefined }) as object)).toBe(true);
    const assignments: Array<string | number> = [];
    const attached = {
      set id(value: string | number) {
        assignments.push(value);
      },
    };
    setComfyNodeId(attached, '00');
    setComfyNodeId(attached, 0);
    expect(assignments).toEqual(['00', 0]);
  });

  test('group resizing preserves host buffer references and updates each coordinate', () => {
    const pos = new Float32Array([1, 2]);
    const size = [3, 4];
    const bounding = new Float32Array([1, 2, 3, 4]);
    const group = { pos, size, _bounding: bounding };
    const rect = { x: 10, y: 20, w: 30, h: 40 };
    writeGroupBounds(group, rect);
    expect(group.pos).toBe(pos);
    expect(group.size).toBe(size);
    expect(group._bounding).toBe(bounding);
    expect(Array.from(pos)).toEqual([10, 20]);
    expect(size).toEqual([30, 40]);
    expect(Array.from(bounding)).toEqual([10, 20, 30, 40]);
    const missing = { pos: [], size: [] };
    writeGroupBounds(missing, rect);
    expect(missing).toEqual({ pos: [10, 20], size: [30, 40] });
  });

  test('boundary and proximity queries keep their distinct public and backing link table precedence', () => {
    const geometry = new ComfyGraphGeometry(console);
    const backing = { id: '3', origin_id: 'private' };
    const exposed = { id: 3, origin_id: 'public' };
    const both = { links: [exposed], _links: [backing] };
    expect(resolveBoundaryLink(both, 3)).toBe(backing);
    expect(geometry.firstLiveLink(both, { link: '3' })).toBe(exposed);
    expect(geometry.firstLiveLink({ _links: [backing] }, { link: 3 })).toBeNull();
    expect(geometry.firstLiveLink({ links: new Map([[3, exposed]]) }, { link: '3' })).toBeNull();
    const methodOnly = {
      ...both,
      getLink() {
        expect(this).toBe(methodOnly);
        return null;
      },
    };
    expect(resolveBoundaryLink(methodOnly, 3)).toBeNull();
    expect(geometry.firstLiveLink(methodOnly, { link: 3 })).toBeNull();
  });

  test('link lookup preserves method precedence, exact Map and array IDs, and record keys', () => {
    const link = { id: 0, origin_id: 1 };
    const other = { id: '0', origin_id: 2 };
    const links = new Map([[0, link]]);
    expect(resolveGraphLink({ getLink: () => other, links }, 0)).toBe(other);
    expect(resolveGraphLink({ getLink: () => null, links }, 0)).toBe(link);
    expect(resolveGraphLink({ links, _links: [other] }, '0')).toBeNull();
    expect(resolveGraphLink({ _links: [link, other] }, '0')).toBe(other);
    expect(resolveGraphLink({ links: { '0': link } }, 0)).toBe(link);
    expect(resolveGraphLink({}, 0)).toBeNull();
  });
  test('getGraphNodes returns _nodes or nodes arrays', () => {
    expect(getGraphNodes(null)).toEqual([]);
    expect(getGraphNodes({ _nodes: [1, 2] })).toEqual([1, 2]);
    expect(getGraphNodes({ nodes: [3] })).toEqual([3]);
    expect(getGraphNodes({ nodes: 'nope' })).toEqual([]);
  });

  test('indexes canonical and historical endpoints independently without reading unused aliases', () => {
    const reads: string[] = [];
    const link = {
      id: 7,
      get origin_id() {
        reads.push('origin_id');
        return 0;
      },
      get origin() {
        throw new Error('an explicit zero has no fallback');
      },
      get target_id() {
        reads.push('target_id');
        return null;
      },
      get target() {
        reads.push('target');
        return '00';
      },
    };
    const empty = { id: 8, origin_id: null, origin: 'legacy', target_id: '', target: 'other' };
    const missing = { id: 9, origin: 'partial' };
    const index = buildLinkIndex({ links: [link, empty, missing] });
    expect(reads).toEqual(['origin_id', 'target_id', 'target']);
    expect(index.outgoing.get('0')?.[0]).toBe(link);
    expect(index.incoming.get('00')?.[0]).toBe(link);
    expect(index.outgoing.get('legacy')?.[0]).toBe(empty);
    expect(index.incoming.get('')?.[0]).toBe(empty);
    expect(index.incoming.has('other')).toBe(false);
    expect(index.outgoing.has('partial')).toBe(false);
    expect(index.links[2]).toBe(missing);
  });

  test('collectGraphLinks supports arrays, maps, and objects', () => {
    const map = new Map([
      ['a', { id: 1 }],
      ['b', null],
    ]);
    expect(collectGraphLinks({ links: [{ id: 1 }, null] })).toEqual([{ id: 1 }]);
    expect(collectGraphLinks({ links: map })).toEqual([{ id: 1 }]);
    expect(collectGraphLinks({ links: { one: { id: 2 }, two: null } })).toEqual([{ id: 2 }]);
    expect(collectGraphLinks({ links: null, _links: { one: { id: 3 }, two: null } })).toEqual([
      { id: 3 },
    ]);
  });

  test('collectGraphLinks reconstructs links from node slots when link tables are unavailable', () => {
    const source = {
      id: 10,
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [42] }],
      inputs: [],
    };
    const target = {
      id: 11,
      outputs: [],
      inputs: [{ name: 'image', type: 'IMAGE', link: 42 }],
    };
    const graph = {
      _nodes: [source, target],
      links: new Map(),
      _links: new Map(),
    };

    expect(collectGraphLinks(graph)).toEqual([
      {
        id: 42,
        origin_id: 10,
        origin_slot: 0,
        target_id: 11,
        target_slot: 0,
        type: 'IMAGE',
      },
    ]);

    target.inputs[0]!.type = 'MASK';
    expect(collectGraphLinks(graph)[0]?.type).toBe('IMAGE');
    source.outputs[0]!.type = '';
    expect(collectGraphLinks(graph)[0]?.type).toBe('MASK');
  });

  test('getGraphGroups returns _groups or groups arrays', () => {
    expect(getGraphGroups(null)).toEqual([]);
    expect(getGraphGroups({ _groups: ['a'] })).toEqual(['a']);
    expect(getGraphGroups({ groups: ['b'] })).toEqual(['b']);
    expect(getGraphGroups({ groups: 'nope' })).toEqual([]);
  });

  test('buildLinkIndex indexes by origin and target', () => {
    const graph = {
      links: [
        { origin_id: 1, target_id: 2, id: 'a' },
        { origin: 2, target: 3, id: 'b' },
      ],
    };
    const { outgoing, incoming, links } = buildLinkIndex(graph);
    expect(links).toHaveLength(2);
    expect(outgoing.get('1')).toHaveLength(1);
    expect(incoming.get('3')).toHaveLength(1);
  });

  test('readNodeBounds prefers getBounding then pos/size', () => {
    const node = {
      getBounding: () => [1, 2, 3, 4],
      pos: [10, 20],
      size: [30, 40],
    };
    expect(readNodeBounds(node)).toEqual([1, 2, 3, 4]);
    expect(readNodeBounds({ pos: [1, 2], size: [3, 4] })).toEqual([1, 2, 3, 4]);
    expect(
      readNodeBounds({
        pos: new Float32Array([5, 6]),
        size: new Float32Array([7, 8]),
      }),
    ).toEqual([5, 6, 7, 8]);
    expect(readNodeBounds({})).toBeNull();
  });

  test('readGroupBounds prefers pos/size over stale _bounding', () => {
    const group = { _bounding: [1, 2, 3, 4] };
    expect(readGroupBounds(group)).toEqual([1, 2, 3, 4]);
    expect(readGroupBounds({ _bounding: [1, 2, 3, 4], pos: [5, 6], size: [7, 8] })).toEqual([
      5, 6, 7, 8,
    ]);
    expect(readGroupBounds({ pos: [5, 6], size: [7, 8] })).toEqual([5, 6, 7, 8]);
    expect(readGroupBounds(null)).toBeNull();
  });

  test('bounds helpers compute centers and containment', () => {
    const node = { pos: [10, 20], size: [30, 40] };
    expect(getNodeCenter(node)).toEqual([25, 40]);
    expect(isPointInBounds([5, 5], [0, 0, 10, 10])).toBe(true);
    expect(isPointInBounds([15, 5], [0, 0, 10, 10])).toBe(false);
  });

  test('read/write widget values handle callbacks safely', () => {
    const widget = {
      name: 'default_alias',
      value: 'demo',
      callback: () => {
        throw new Error('nope');
      },
    };
    const node = { widgets: [widget] };
    expect(readWidgetValue(node, 'default_alias')).toBe('demo');
    expect(writeWidgetValue(node, 'default_alias', 'next')).toBe(true);
    expect(widget.value).toBe('next');
  });

  test('read/write widget values support legacy cube_name default alias widgets', () => {
    const widget = { name: 'cube_name', value: 'Legacy Demo' };
    const node = { widgets: [widget] };
    expect(readWidgetValue(node, 'default_alias')).toBe('Legacy Demo');
    expect(writeWidgetValue(node, 'default_alias', 'Updated Demo')).toBe(true);
    expect(widget.value).toBe('Updated Demo');
  });

  test('vector helpers coerce and default values', () => {
    expect(readVector2(null, 1, 2)).toEqual([1, 2]);
    expect(readVector2(['3', '4'])).toEqual([3, 4]);
    expect(readVector2(['x', 2], 9, 9)).toEqual([9, 2]);
    expect(readVector2(new Float32Array([3, 4]))).toEqual([3, 4]);
    expect(readVector2(new Float64Array([5, 6]))).toEqual([5, 6]);
    expect(coerceVec2([1, 2])).toEqual([1, 2]);
    expect(coerceVec2(new Float32Array([7, 8]))).toEqual([7, 8]);
    expect(coerceVec2([1, 'x'])).toBeNull();
  });

  test('updateMarkersForCubeId updates cube markers only', () => {
    const marker = {
      type: 'SugarCubes.CubeInput',
      widgets: [
        { name: 'cube_id', value: 'old' },
        { name: 'default_alias', value: 'Old Name' },
        { name: 'instance_id', value: '' },
      ],
    };
    const other = {
      type: 'Other.Node',
      widgets: [
        { name: 'cube_id', value: 'old' },
        { name: 'default_alias', value: 'Old Name' },
      ],
    };
    const graph = { _nodes: [marker, other] };
    expect(updateMarkersForCubeId(graph, 'old', { cubeId: 'new', defaultAlias: 'New Name' })).toBe(
      1,
    );
    expect(readWidgetValue(marker, 'cube_id')).toBe('new');
    expect(readWidgetValue(marker, 'default_alias')).toBe('New Name');
  });

  test('cube marker instance_id helpers read and write', () => {
    const marker = {
      type: 'SugarCubes.CubeInput',
      widgets: [{ name: 'instance_id', value: '' }],
    };
    expect(readCubeMarkerInstanceId(marker)).toBe('');
    expect(writeCubeMarkerInstanceId(marker, 'inst-1')).toBe(true);
    expect(readCubeMarkerInstanceId(marker)).toBe('inst-1');
  });

  test('resolveInstanceDisplayName prefers custom alias then default alias', () => {
    const metadata = { instance_alias: 'Alias Name', default_alias: 'Canonical Name' };
    const group = { title: 'Group Title' };
    expect(resolveInstanceDisplayName({ metadata, group, fallback: 'Fallback' })).toBe(
      'Alias Name',
    );
    expect(
      resolveInstanceDisplayName({
        metadata: {
          instance_alias: 'Canonical Name',
          default_alias: 'Canonical Name',
        },
      }),
    ).toBe('Canonical Name');
    expect(
      resolveInstanceDisplayName({
        metadata: { instance_alias: '', default_alias: 'Canonical Name' },
      }),
    ).toBe('Canonical Name');
    expect(
      resolveInstanceDisplayName({ metadata: { instance_alias: '' }, group, fallback: 'Fallback' }),
    ).toBe('Group Title');
    expect(
      resolveInstanceDisplayName({ metadata: { instance_alias: '' }, fallback: 'Fallback' }),
    ).toBe('Fallback');
  });
});

test('surface inference skips a blank workflow type and requires one matching class and field', () => {
  const accesses: string[] = [];
  const node = {
    id: 8,
    widgets: [{ name: 'seed' }],
    get type() {
      accesses.push('type');
      return ' ';
    },
    get class_type() {
      accesses.push('class_type');
      return ' KSampler ';
    },
  };
  const surface = { controls: [{ symbol: 'sampler', class_type: 'KSampler', input_name: 'seed' }] };
  expect(buildSurfaceNodesBySymbol({ nodes: [node] }, [8], surface).get('sampler')).toBe(node);
  expect(accesses).toEqual(['type', 'type', 'class_type', 'class_type', 'class_type']);
  const conflicting = { id: 9, type: 'KSampler', widgets: [{ name: 'seed' }] };
  expect(
    buildSurfaceNodesBySymbol({ nodes: [node, conflicting] }, [8, 9], surface).has('sampler'),
  ).toBe(false);
});

test('native node labels use the current setter and restore an absent title', () => {
  const calls: string[] = [];
  const node = {
    get title() {
      return calls.at(-1) ?? '';
    },
    set title(text: string) {
      expect(this).toBe(node);
      calls.push(text);
    },
  };
  expect(comfyNodeTitle(node)).toBe('');
  setComfyNodeTitle(node, ' A ');
  expect(comfyNodeTitle(node)).toBe(' A ');
  restoreComfyNodeTitle(node, '');
  expect(calls).toEqual([' A ', '']);
  const missing = {};
  setComfyNodeTitle(missing, 'A');
  restoreComfyNodeTitle(missing, undefined);
  expect(Object.hasOwn(missing, 'title')).toBe(false);
});

test('drawing uses the live group style while snapshots retain the raw color', () => {
  const group = { color: '  ', bgcolor: ' #aabbcc ', font_size: 18 };
  expect(comfyGroupTitleColor(group)).toBe('#aabbcc');
  expect(comfyGroupColor(group)).toBe('  ');
  group.color = ' #000 ';
  expect(comfyGroupTitleColor(group)).toBe('#000');
  expect(comfyGroupFontSize(group)).toBe(18);
  expect(comfyGroupConstructor(undefined)).toBeUndefined();
  expect(comfyGroupFont(null)).toBe('');
});

test('native field presentation follows the current mount and literal permission flags', () => {
  const element = {};
  const widget = { name: 'prompt', element, computedDisabled: false };
  expect(comfyWidgetElement(widget)).toBe(element);
  expect(isComfyWidgetDisabled(widget)).toBe(false);
  widget.computedDisabled = true;
  widget.element = {};
  expect(comfyWidgetElement(widget)).not.toBe(element);
  expect(isComfyWidgetDisabled(widget)).toBe(true);
  expect(isComfyCanvasReadOnly({ read_only: 1 })).toBe(false);
  expect(isComfyCanvasReadOnly({ read_only: true })).toBe(true);
});

test('selection refresh invokes the bound canvas and preserves optional notification', () => {
  const calls: unknown[] = [];
  const canvas = {
    updateSelectedItems() {
      calls.push(this);
    },
  };
  const notify = bindComfySelectionRefresh(canvas);
  expect(notify).not.toBeNull();
  refreshComfySelection({ updateSelectedItems: () => notify?.() });
  refreshComfySelection({});
  expect(calls).toEqual([canvas]);
  expect(bindComfySelectionRefresh({})).toBeNull();
});
