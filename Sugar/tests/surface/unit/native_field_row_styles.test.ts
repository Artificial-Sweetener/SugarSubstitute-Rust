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
/** Prove themed graph cards lay out field rows as workspace cards do, keeping their sockets. */
import { afterEach, expect, test } from '@jest/globals';

import { nativeFieldRowCss } from '../../../frontend/comfyui/ui/surface/appearance/NativeFieldRowStyles.js';

afterEach(() => document.body.replaceChildren());

interface Rule {
  readonly selector: string;
  readonly declarations: string;
}

/** Read the row rules as selector and declaration pairs. */
function rowRules(): Rule[] {
  const css = nativeFieldRowCss().replace(/\/\*[\s\S]*?\*\//g, '');
  return Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g), (match) => ({
    selector: match[1]!.trim(),
    declarations: match[2]!.replace(/\s+/g, ' ').trim(),
  }));
}

/** Whether a rule that makes the given declaration applies to the element. */
function styled(element: Element, declaration: string): boolean {
  return rowRules().some(
    (rule) => rule.declarations.includes(declaration) && element.matches(rule.selector),
  );
}

/** Mount a card's field list on the graph or inside a workspace card. */
function mountCard(surface: 'graph' | 'workspace', rows: string): HTMLElement {
  const card = `<div class="lg-node" data-sc-style-node><div data-sc-style-fields>${rows}</div></div>`;
  document.body.innerHTML =
    surface === 'graph'
      ? card
      : `<section class="sugarcubes-cube-face__node-card">${card}</section>`;
  return document.querySelector<HTMLElement>('[data-sc-style-fields]')!;
}

const FIELD =
  '<div data-sc-style-control data-sc-style-layout><div data-sc-style-caption>width</div><div data-sc-style-value></div></div>';

test.each(['graph', 'workspace'] as const)(
  'a %s row puts its socket first and its field beside it',
  (surface) => {
    const fields = mountCard(
      surface,
      `<div data-sc-style-row><div class="socket"></div>${FIELD}</div>`,
    );
    const row = fields.querySelector('[data-sc-style-row]')!;
    expect(styled(row, 'grid-template-columns:20px minmax(0,1fr)')).toBe(true);
    expect(styled(row.querySelector('[data-sc-style-layout]')!, 'grid-column:2;')).toBe(true);
    expect(styled(row.querySelector('[data-sc-style-layout]')!, 'display:flex')).toBe(true);
  },
);

test('a graph row keeps its socket at the card edge, where a workspace row is inset', () => {
  const graphRow = mountCard('graph', `<div data-sc-style-row>${FIELD}</div>`).firstElementChild!;
  expect(styled(graphRow, 'grid-template-columns:30px minmax(0,1fr); padding-left:0')).toBe(true);
  const workspaceRow = mountCard(
    'workspace',
    `<div data-sc-style-row>${FIELD}</div>`,
  ).firstElementChild!;
  expect(styled(workspaceRow, 'padding-left:0')).toBe(false);
  expect(styled(workspaceRow, 'padding-left:10px')).toBe(true);
});

test('a card on a Cube on the graph is laid out as a workspace card', () => {
  const fields = mountCard(
    'workspace',
    `<div data-sc-style-row data-sc-style-layout>${FIELD}</div>`,
  );
  const cube = document.createElement('div');
  cube.className = 'lg-node';
  cube.append(...document.body.children);
  document.body.append(cube);
  const row = fields.firstElementChild!;
  expect(styled(fields, 'grid-template-columns:minmax(0,1fr)')).toBe(false);
  expect(styled(row, 'padding-left:0')).toBe(false);
  expect(styled(row, 'padding-left:10px')).toBe(true);
  expect(styled(row, '--sc-field-socket-inset:30px')).toBe(false);
  expect(styled(row.firstElementChild!, 'flex-basis:30px')).toBe(false);
});

test.each(['graph', 'workspace'] as const)(
  'a %s row that is its own layout stays in its place and gives its socket the column width',
  (surface) => {
    const fields = mountCard(
      surface,
      '<div data-sc-style-row data-sc-style-layout><div class="socket"></div><label data-sc-field-caption data-sc-style-caption>width</label><div data-sc-style-value></div></div>',
    );
    const row = fields.querySelector('[data-sc-style-row]')!;
    expect(styled(row, 'grid-column:2;')).toBe(false);
    expect(styled(row.querySelector('.socket')!, 'flex:0 0 20px')).toBe(true);
    expect(styled(row.querySelector('.socket')!, 'flex-basis:30px')).toBe(surface === 'graph');
  },
);

test('a host wrapper around the layout sits beside the socket on the socket row', () => {
  const fields = mountCard(
    'graph',
    `<div data-sc-style-row><div data-testid="node-widget"><div class="socket"></div><div class="wrapper">${FIELD}</div></div></div>`,
  );
  expect(styled(fields.querySelector('.wrapper')!, 'grid-column:2 / -1; grid-row:1')).toBe(true);
});

test("a choice filling a field's value leaves the value's own cell as the host lays it out", () => {
  const row = (choice: string): string =>
    `<div data-sc-style-row data-sc-style-layout><div class="socket"></div><label data-sc-field-caption data-sc-style-caption>sampler</label><div data-sc-style-value><div class="cell"><div data-sc-style-layout ${choice}></div></div></div></div>`;
  const cell = (choice: string): Element =>
    mountCard('workspace', row(choice)).querySelector('.cell')!;
  expect(styled(cell(''), 'display:block')).toBe(true);
  expect(styled(cell('data-sc-choice-inline'), 'display:block')).toBe(false);
});

test('a graph text box keeps its socket where a workspace text box hides it', () => {
  const row =
    '<div data-sc-style-row data-sc-style-kind="multiline"><div class="socket"></div><div data-sc-style-control><textarea></textarea></div></div>';
  const graphSocket = mountCard('graph', row).querySelector('.socket')!;
  expect(styled(graphSocket, 'display:none')).toBe(false);
  const workspaceSocket = mountCard('workspace', row).querySelector('.socket')!;
  expect(styled(workspaceSocket, 'display:none')).toBe(true);
});

test('a text box a host wraps twice stands beside its socket, and fills a workspace row', () => {
  const row =
    '<div data-sc-style-row data-sc-style-kind="multiline"><div data-testid="node-widget"><div class="socket"></div><div class="wrapper"><div data-sc-style-control><textarea></textarea></div></div></div></div>';
  for (const surface of ['graph', 'workspace'] as const) {
    const fields = mountCard(surface, row);
    const field = fields.querySelector('[data-testid="node-widget"]')!;
    expect(styled(field, 'display:none')).toBe(false);
    expect(styled(field, 'display:block')).toBe(surface === 'workspace');
    expect(styled(fields.querySelector('.socket')!, 'display:none')).toBe(surface === 'workspace');
    expect(styled(fields.querySelector('.wrapper')!, 'display:contents')).toBe(true);
    const box = fields.querySelector('[data-sc-style-control]')!;
    expect(styled(box, 'grid-column:2 / -1')).toBe(true);
  }
});

test('a widget a theme mounts outside the field list keeps its own layout', () => {
  const fields = mountCard(
    'graph',
    `<div><div class="sc-overrides-graph-content"><div class="sc-override-control" data-sc-style-node data-sc-style-row>${FIELD}</div></div></div>`,
  );
  const mounted = fields.querySelector('.sc-override-control')!;
  expect(styled(mounted, 'grid-template-columns')).toBe(false);
  expect(styled(mounted.querySelector('[data-sc-style-layout]')!, 'grid-column:2;')).toBe(false);
});

test.each(['graph', 'workspace'] as const)(
  'a %s row that is its own layout keeps a field height in its socket column',
  (surface) => {
    const fields = mountCard(
      surface,
      '<div data-sc-style-row data-sc-style-layout><div class="socket"></div><label data-sc-field-caption data-sc-style-caption>width</label><div data-sc-style-value></div></div>',
    );
    expect(styled(fields.querySelector('.socket')!, 'min-height:33px')).toBe(true);
  },
);

test.each<['graph' | 'workspace', string]>([
  ['graph', '30px'],
  ['workspace', '20px'],
])(
  'a %s row that is its own layout leaves its socket column out of its value share',
  (surface, inset) => {
    const row = mountCard(
      surface,
      '<div data-sc-style-row data-sc-style-layout><div class="socket"></div><div data-sc-style-value></div></div>',
    ).firstElementChild!;
    expect(styled(row, `--sc-field-socket-inset:${inset}`)).toBe(true);
    const nested = mountCard(surface, `<div data-sc-style-row>${FIELD}</div>`).firstElementChild!;
    expect(styled(nested, '--sc-field-socket-inset:')).toBe(false);
  },
);
