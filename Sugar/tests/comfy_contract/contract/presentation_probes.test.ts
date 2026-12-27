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
/** Exercise the same browser-side lookup function used for the installed visual evidence. */
import { expect, test } from '@jest/globals';
import {
  observePresentation,
  presentationQueries,
  themeRoleNames,
} from '../support/PresentationProbes.js';

import { gimpThemeTokens } from '../../../frontend/comfyui/ui/surface/appearance/GimpThemeTokens.js';

test('graph clips compare by the rendered edge while misplaced edges retain their coordinates', () => {
  const graph = document.createElement('div');
  graph.id = 'graph-canvas-container';
  document.body.append(graph);
  const property = '--sc-output-graph-layer-clip';
  const sample = (height: number, clip: string) => {
    graph.getBoundingClientRect = () => ({
      x: 0,
      y: 0,
      top: 0,
      bottom: height,
      left: 0,
      right: 1000,
      width: 1000,
      height,
      toJSON: () => ({ height }),
    });
    graph.style.setProperty(property, clip);
    return observePresentation(graph, { selectors: [property], productCssPrefixes: [] })[property];
  };
  try {
    const tall = 'inset(0px 0px calc(100% - 802px) 0px)';
    const short = 'inset(0px 0px calc(100% - 682px) 0px)';
    expect(sample(802, tall)).toEqual(['inset to graph bottom']);
    expect(sample(682, short)).toEqual(sample(802, tall));
    expect(sample(682, tall)).toEqual([tall]);
    expect(sample(0, short)).toEqual([short]);
    expect(sample(682, 'none')).toEqual(['none']);
  } finally {
    graph.remove();
  }
});

test('an optional node inheriting the graph clip does not add a second canvas edge', () => {
  const graph = document.createElement('div');
  graph.id = 'graph-canvas-container';
  graph.innerHTML =
    '<canvas id="graph-canvas"></canvas><div class="lg-node" data-node-id="1"></div>';
  document.body.append(graph);
  const property = '--sc-output-graph-layer-clip';
  try {
    for (const child of graph.querySelectorAll<HTMLElement>('*'))
      child.style.setProperty(property, 'inset(0px)');
    const sample = () =>
      observePresentation(document.documentElement, {
        selectors: [property],
        productCssPrefixes: [],
      })[property];
    expect(sample()).toEqual(['graph canvas: inset(0px)']);
    graph.querySelector('.lg-node')?.remove();
    expect(sample()).toEqual(['graph canvas: inset(0px)']);
  } finally {
    graph.remove();
  }
});

test('checks every resolved semantic role supplied by a complete theme provider', async () => {
  const roles = Object.keys(gimpThemeTokens(true))
    .map((role) => '--sc-' + role)
    .sort();
  expect(await themeRoleNames()).toEqual(roles);
  expect((await presentationQueries()).selectors).toEqual(expect.arrayContaining(roles));
});

test('distinguishes native ID and selector lookups and confines an open dialog to its own surface', () => {
  const dialog = document.createElement('section');
  dialog.innerHTML =
    '<span id="button"></span><input id="native.search" data-testid="a.b" role="searchbox">';
  const outside = document.createElement('button');
  document.body.replaceChildren(dialog, outside);
  try {
    const queries = {
      selectors: ['button', 'ID=button', 'ID=native.search', '[data-testid="a.b"]', 'section'],
      productCssPrefixes: [],
    };
    const scoped = observePresentation(dialog, queries);
    expect(scoped).toEqual({
      'ID=button': ['span'],
      'ID=native.search': ['input[role=searchbox]'],
      '[data-testid="a.b"]': ['input[role=searchbox]'],
      section: ['section'],
    });
    expect(observePresentation(document.documentElement, queries)).toEqual({
      ...scoped,
      button: ['button'],
    });
  } finally {
    document.body.replaceChildren();
  }
});

test('collects authored theme dependencies and resolved SugarCubes roles on the mounted surface', async () => {
  const queries = await presentationQueries();
  expect(queries.selectors).toEqual(
    expect.arrayContaining([
      '--spectrum-gray-900',
      '--mod-checkbox-checkmark-color',
      '--sc-accent-color',
    ]),
  );
  const card = document.createElement('div');
  card.style.setProperty('--spectrum-gray-900', '#fafafa');
  card.style.setProperty('--sc-generated-role', '7px');
  card.style.setProperty('--sp-reorder-native-part-1-outline', 'red');
  card.style.setProperty('--sugarprompt-content-inset', '4px');
  card.style.setProperty(
    '--sc-own-asset',
    'url("' + location.origin + '/extensions/SugarCubes/copy.svg")',
  );
  card.style.setProperty('--sc-external-asset', 'url("https://assets.example.org/icon.svg")');
  document.body.append(card);
  try {
    const measured = observePresentation(card, {
      ...queries,
      selectors: ['--spectrum-gray-900', '--unavailable'],
    });
    expect(measured).toEqual({
      '--spectrum-gray-900': ['#fafafa'],
      '--sc-generated-role': ['7px'],
      '--sp-reorder-native-part-1-outline': ['red'],
      '--sugarprompt-content-inset': ['4px'],
      '--sc-own-asset': ['url("/extensions/SugarCubes/copy.svg")'],
      '--sc-external-asset': ['url("https://assets.example.org/icon.svg")'],
    });
  } finally {
    card.remove();
  }
});

test('a projected prompt records generated paint values on its content, line and reorder chip', async () => {
  const editor = document.createElement('div');
  editor.className = 'cm-editor';
  editor.innerHTML =
    '<div class="cm-content"><div class="cm-line"><span class="sp-reorder-chip"></span></div></div>';
  const content = editor.querySelector<HTMLElement>('.cm-content');
  const line = editor.querySelector<HTMLElement>('.cm-line');
  const chip = editor.querySelector<HTMLElement>('.sp-reorder-chip');
  if (!content || !line || !chip) throw new Error('Missing prompt test surface');
  content.style.setProperty('--sugarprompt-content-inset', '4px');
  line.style.setProperty('--sp-scene-fill', 'blue');
  chip.style.setProperty('--sp-reorder-native-0-2-outline', 'red');
  document.body.append(editor);
  try {
    const observed = observePresentation(editor, {
      ...(await presentationQueries()),
      selectors: [],
    });
    expect(observed['--sugarprompt-content-inset']).toContain('prompt content: 4px');
    expect(observed['--sp-scene-fill']).toContain('prompt line: blue');
    expect(observed['--sp-reorder-native-0-2-outline']).toEqual(['prompt chip: red']);
  } finally {
    editor.remove();
  }
});

test('measures each native Cube port position on its own card and slot', async () => {
  const root = document.createElement('div');
  root.innerHTML = [1, 2]
    .map(
      (id) =>
        `<div class="lg-node" data-node-id="${id}" data-sugarcube-node="true">
      <i data-sugarcube-boundary-direction="input" data-sugarcube-boundary-index="0" style="--sugarcube-boundary-position:${id * 12}px"></i>
      <i data-sugarcube-boundary-direction="output" data-sugarcube-boundary-index="1" style="--sugarcube-boundary-position:${id * 25}px"></i>
    </div>`,
    )
    .join('');
  document.body.append(root);
  try {
    const queries = await presentationQueries();
    const property = '--sugarcube-boundary-position';
    expect(queries.selectors).toContain(property);
    expect(observePresentation(document.documentElement, queries)[property]).toEqual([
      'node 1 input 0: 12px',
      'node 1 output 1: 25px',
      'node 2 input 0: 24px',
      'node 2 output 1: 50px',
    ]);
    expect(observePresentation(root.firstElementChild!, queries)[property]).toEqual([
      'node 1 input 0: 12px',
      'node 1 output 1: 25px',
    ]);
  } finally {
    root.remove();
  }
});
