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
/** Prove reversible native layout and actual queue-button ownership through Substitute presentation. */
import { graphShell } from '../support/GraphShell.js';
import {
  mountToolbarAction,
  observeToolbar,
  toolbarSurface,
  toolbarBinding,
} from '../../../frontend/comfyui/ui/core/ToolbarSurface.js';
import { jest } from '@jest/globals';
import { SubstituteToolbarLayout } from '../../../frontend/comfyui/ui/surface/frame/SubstituteToolbarLayout.js';
import { substituteToolbarCss } from '../../../frontend/comfyui/ui/surface/frame/SubstituteToolbarStyles.js';
import { ComfyGenerationQueueSurface } from '../../../frontend/comfyui/ui/surface/frame/ComfyGenerationQueueSurface.js';
import { substituteFrameCss } from '../../../frontend/comfyui/ui/surface/frame/SubstituteFrameStyles.js';
import { workflowTabCss } from '../../../frontend/comfyui/ui/surface/frame/WorkflowTabStyles.js';

afterEach(() => {
  document.body.replaceChildren();
  document.head.replaceChildren();
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  jest.restoreAllMocks();
});

/** Provide the frame and its progress tracks that the toolbar layout places on the row edge. */
function frameProgress(): [HTMLElement, HTMLElement] {
  const frame = document.createElement('header');
  const progress = document.createElement('div');
  frame.append(progress);
  document.body.append(frame);
  return [frame, progress];
}

test('frame paint stays independent of view mode and queue overflow cannot expand the opaque row', () => {
  const style = document.createElement('style');
  style.textContent = substituteFrameCss;
  document.head.append(style);
  const frame = document.createElement('header');
  frame.className = 'sc-substitute-frame';
  document.body.append(frame);
  const rules = [...(style.sheet?.cssRules ?? [])].filter(
    // JSDOM represents unsupported @property registrations as CSSStyleRule instances.
    (rule): rule is CSSStyleRule =>
      rule instanceof CSSStyleRule && !rule.selectorText.startsWith('@'),
  );
  const framePaint = rules.find(
    (rule) => frame.matches(rule.selectorText) && rule.style.getPropertyValue('background'),
  );
  expect(framePaint?.style.getPropertyValue('background')).toBe(
    'var(--sc-native-frame-background,#000)',
  );
  expect(framePaint?.style.getPropertyValue('--sc-frame-muted')).toBe(
    'var(--sc-native-frame-foreground,rgba(255,255,255,.788))',
  );
  frame.dataset.colorScheme = 'light';
  expect(
    rules
      .filter((rule) => frame.matches(rule.selectorText) && rule !== framePaint)
      .some((rule) => rule.style.getPropertyValue('--sc-frame-muted')),
  ).toBe(false);

  const menu = document.createElement('div');
  menu.className = 'native-toolbar-menu';
  const nativeSpacing = document.createElement('style');
  nativeSpacing.textContent = '.native-toolbar-menu { padding-top:4px; gap:4px; }';
  document.head.append(nativeSpacing);
  menu.setAttribute('data-sc-substitute-toolbar-menu', '');
  const line = document.createElement('div');
  line.setAttribute('data-sc-substitute-toolbar-line', '');
  const progress = document.createElement('div');
  menu.append(line, progress);
  document.body.append(menu);
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  const layout = new SubstituteToolbarLayout(document, ...frameProgress());
  const toolbarStyle = document.head.lastElementChild;
  if (!(toolbarStyle instanceof HTMLStyleElement) || !toolbarStyle.sheet)
    throw new Error('Substitute toolbar stylesheet is missing');
  const toolbarRules = [...toolbarStyle.sheet.cssRules].filter(
    (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
  );
  const paints = (surface: HTMLElement): string[] =>
    toolbarRules
      // jsdom cannot parse the relational selectors that place the row above side panels;
      // those rules set no background, so they are no paint of the row.
      .filter((rule) => !rule.selectorText.includes(':has(') && surface.matches(rule.selectorText))
      .map((rule) => rule.style.getPropertyValue('background'))
      .filter(Boolean);
  // A translucent desktop wash must cover the row once: the menu owns it for its nested line.
  expect(paints(menu)).toEqual(['var(--sc-substitute-toolbar-fill,var(--comfy-menu-bg,#202020))']);
  expect(paints(line).at(-1)).toBe('transparent');
  menu.removeAttribute('data-sc-substitute-toolbar-menu');
  expect(paints(line)).toEqual(['var(--sc-substitute-toolbar-fill,var(--comfy-menu-bg,#202020))']);
  menu.setAttribute('data-sc-substitute-toolbar-menu', '');
  expect(getComputedStyle(line).height).toBe('44px');
  expect(getComputedStyle(menu).paddingTop).toBe('0px');
  expect(getComputedStyle(menu).gap).toBe('0');
  const queue = document.createElement('div');
  queue.style.height = '600px';
  line.append(queue);
  expect(getComputedStyle(line).height).toBe('44px');
  expect(getComputedStyle(line).overflow).toBe('visible');
  expect(getComputedStyle(queue).height).toBe('600px');
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  expect(getComputedStyle(menu).paddingTop).toBe('4px');
  expect(getComputedStyle(menu).gap).toBe('4px');
  layout.dispose();
});

test('selected tabs share the toolbar surface, which the desktop frame replaces with its wash', () => {
  const style = document.createElement('style');
  style.textContent = workflowTabCss;
  document.head.append(style);
  const rules = [...(style.sheet?.cssRules ?? [])].filter(
    (rule): rule is CSSStyleRule => rule instanceof CSSStyleRule,
  );
  const selectedPaint = rules.filter(
    (rule) =>
      rule.selectorText.includes("[aria-selected='true']") &&
      !rule.selectorText.includes(':not(') &&
      !rule.selectorText.includes('::after') &&
      rule.style.getPropertyValue('background'),
  );
  expect(selectedPaint).toHaveLength(1);
  expect(selectedPaint[0]?.style.getPropertyValue('background')).toBe(
    'var(--sc-workflow-tab-selected-fill,var(--comfy-menu-bg,#202020))',
  );
});

test('Substitute workspace fills the frame edge to edge without moving unrelated splitters', () => {
  const nativeStyle = document.createElement('style');
  nativeStyle.textContent = '.splitter-overlay-bottom { margin:0 4px 4px; }';
  const frameStyle = document.createElement('style');
  frameStyle.textContent = substituteFrameCss;
  document.head.append(nativeStyle, frameStyle);
  const workspace = document.createElement('div');
  workspace.className = 'splitter-overlay-bottom';
  const graph = document.createElement('div');
  graph.className = 'graph-canvas-panel';
  workspace.append(graph);
  const unrelated = document.createElement('div');
  unrelated.className = 'splitter-overlay-bottom';
  document.body.append(workspace, unrelated);
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  expect(getComputedStyle(workspace).marginLeft).toBe('0px');
  expect(getComputedStyle(workspace).marginRight).toBe('0px');
  expect(getComputedStyle(workspace).marginBottom).toBe('0px');
  expect(getComputedStyle(unrelated).marginLeft).toBe('4px');
  expect(getComputedStyle(unrelated).marginBottom).toBe('4px');
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  expect(getComputedStyle(workspace).marginLeft).toBe('4px');
  expect(getComputedStyle(workspace).marginRight).toBe('4px');
  expect(getComputedStyle(workspace).marginBottom).toBe('4px');
});

test('workflow and native toolbar wrappers receive reversible marks without moving host controls', async () => {
  const line = document.createElement('div');
  const workflowColumn = document.createElement('div');
  const workflowGroup = document.createElement('div');
  const workflow = document.createElement('button');
  workflow.setAttribute('aria-label', 'Workflow actions');
  workflowGroup.append(workflow);
  workflowColumn.append(workflowGroup);
  const column = document.createElement('div');
  const bar = document.createElement('div');
  bar.className = 'actionbar-container';
  column.append(bar);
  line.append(workflowColumn, column);
  graphShell().append(line);
  const layout = new SubstituteToolbarLayout(document, ...frameProgress());
  expect(workflow.parentElement).toBe(workflowGroup);
  expect(workflowGroup.hasAttribute('data-sc-workflow-selector')).toBe(true);
  expect(bar.parentElement).toBe(column);
  expect(line.hasAttribute('data-sc-substitute-toolbar-line')).toBe(true);
  expect(workflowColumn.hasAttribute('data-sc-substitute-workflow-column')).toBe(true);
  expect(column.hasAttribute('data-sc-substitute-toolbar-column')).toBe(true);
  const replacement = document.createElement('div');
  replacement.className = 'actionbar-container';
  bar.replaceWith(replacement);
  await Promise.resolve();
  expect(bar.hasAttribute('data-sc-substitute-toolbar')).toBe(false);
  expect(replacement.hasAttribute('data-sc-substitute-toolbar')).toBe(true);
  layout.dispose();
  expect(document.querySelector('[data-sc-substitute-toolbar-line]')).toBeNull();
});

test('a grouped workflow actions control and a carded action bar are marked and still locate the toolbar row', () => {
  const line = document.createElement('div');
  const workflowColumn = document.createElement('div');
  const group = document.createElement('div');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'Workflow actions');
  const active = document.createElement('button');
  active.setAttribute('aria-label', 'Graph workflow actions');
  active.setAttribute('aria-haspopup', 'menu');
  group.append(active);
  workflowColumn.append(group);
  const column = document.createElement('div');
  const bar = document.createElement('div');
  bar.className = 'actionbar-container';
  column.append(bar);
  line.append(workflowColumn, column);
  graphShell().append(line);
  const card = document.createElement('div');
  card.dataset.testid = 'action-bar-card';
  bar.replaceWith(card);
  card.append(bar);
  const layout = new SubstituteToolbarLayout(document, ...frameProgress());
  expect(card.hasAttribute('data-sc-substitute-toolbar-card')).toBe(true);
  expect(substituteToolbarCss.replace(/\s+/g, ' ')).toContain(
    ':root[data-sc-substitute-frame] [data-sc-substitute-toolbar-card] { z-index:auto!important; }',
  );
  expect(group.hasAttribute('data-sc-workflow-selector')).toBe(true);
  expect(workflowColumn.hasAttribute('data-sc-workflow-selector')).toBe(false);
  expect(line.hasAttribute('data-sc-substitute-toolbar-line')).toBe(true);
  expect(workflowColumn.hasAttribute('data-sc-substitute-workflow-column')).toBe(true);
  expect(column.hasAttribute('data-sc-substitute-toolbar-column')).toBe(true);
  layout.dispose();
  expect(group.hasAttribute('data-sc-workflow-selector')).toBe(false);
  expect(card.hasAttribute('data-sc-substitute-toolbar-card')).toBe(false);
});

test('a row nested in host wrappers is docked and flattened as in the older host form', () => {
  // ComfyUI frontend 1.59: menu > wrapper > row, and column > action bars > card > bar.
  const menu = graphShell().appendChild(document.createElement('div'));
  menu.className = 'sc-output-workspace-topmenu';
  const menuWrapper = menu.appendChild(document.createElement('div'));
  const line = menuWrapper.appendChild(document.createElement('div'));
  const workflowColumn = line.appendChild(document.createElement('div'));
  const workflow = workflowColumn.appendChild(document.createElement('button'));
  workflow.setAttribute('aria-label', 'Workflow actions');
  const column = line.appendChild(document.createElement('div'));
  const bars = column.appendChild(document.createElement('div'));
  const card = bars.appendChild(document.createElement('div'));
  card.dataset.testid = 'action-bar-card';
  const bar = card.appendChild(document.createElement('div'));
  bar.className = 'actionbar-container';
  const layout = new SubstituteToolbarLayout(document, ...frameProgress());
  expect(menu.hasAttribute('data-sc-substitute-toolbar-menu')).toBe(true);
  expect(menuWrapper.hasAttribute('data-sc-substitute-toolbar-wrapper')).toBe(true);
  expect(line.hasAttribute('data-sc-substitute-toolbar-line')).toBe(true);
  expect(column.hasAttribute('data-sc-substitute-toolbar-column')).toBe(true);
  expect(bars.hasAttribute('data-sc-substitute-toolbar-wrapper')).toBe(true);
  expect(card.hasAttribute('data-sc-substitute-toolbar-card')).toBe(true);
  expect(substituteToolbarCss.replace(/\s+/g, ' ')).toContain(
    ':root[data-sc-substitute-frame] :is([data-sc-substitute-toolbar-card],[data-sc-substitute-toolbar-wrapper]) { flex:1 1 auto; width:100%; min-width:0; max-height:none; margin:0; padding:0; gap:0; border:0; border-radius:0; box-shadow:none; background:transparent; }',
  );
  layout.dispose();
  for (const element of [menu, menuWrapper, bars, card])
    expect([...element.attributes].map((attribute) => attribute.name)).not.toContain(
      expect.stringMatching(/^data-sc-substitute/),
    );
  menu.remove();
});

test('Extensions stays off the override row through late mounts and restores on mode exit', async () => {
  const row = document.createElement('div');
  const bar = document.createElement('div');
  bar.className = 'actionbar-container';
  const overrides = document.createElement('div');
  overrides.className = 'sc-overrides-dock-slot';
  bar.append(overrides);
  row.append(bar);
  graphShell().append(row);
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  const layout = new SubstituteToolbarLayout(document, ...frameProgress());
  const wrapper = document.createElement('div');
  const extensions = document.createElement('button');
  extensions.setAttribute('aria-label', 'Extensions traduites');
  const icon = document.createElement('i');
  icon.className = 'icon-[comfy--extensions-blocks] size-4';
  extensions.append(icon);
  wrapper.append(extensions);
  const open = jest.fn();
  extensions.addEventListener('click', open);
  row.prepend(wrapper);
  await Promise.resolve();
  expect(getComputedStyle(wrapper).display).toBe('none');
  expect(getComputedStyle(bar).display).not.toBe('none');
  expect(getComputedStyle(overrides).display).not.toBe('none');
  expect(extensions.parentElement).toBe(wrapper);
  const late = document.createElement('button');
  late.setAttribute('aria-label', 'Cloud');
  wrapper.append(late);
  expect(getComputedStyle(wrapper).display).not.toBe('none');
  expect(getComputedStyle(extensions).display).toBe('none');
  expect(getComputedStyle(late).display).not.toBe('none');
  late.remove();
  const replacement = wrapper.cloneNode(true);
  if (!(replacement instanceof HTMLElement)) throw new Error('Expected a native manager wrapper');
  wrapper.replaceWith(replacement);
  await Promise.resolve();
  expect(wrapper.hasAttribute('data-sc-substitute-extensions')).toBe(false);
  expect(getComputedStyle(replacement).display).toBe('none');
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  expect(getComputedStyle(replacement).display).not.toBe('none');
  layout.dispose();
  expect(document.querySelector('[data-sc-substitute-extensions]')).toBeNull();
  extensions.click();
  expect(open).toHaveBeenCalledTimes(1);
});

test('an Extensions button inside the action bar hides alone and returns on mode exit', async () => {
  const row = document.createElement('div');
  const bar = document.createElement('div');
  bar.className = 'actionbar-container';
  const run = document.createElement('button');
  const extensions = document.createElement('button');
  const icon = document.createElement('i');
  icon.className = 'icon-[comfy--extensions-blocks] size-4';
  extensions.append(icon);
  bar.append(run, extensions);
  row.append(bar);
  graphShell().append(row);
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  const layout = new SubstituteToolbarLayout(document, ...frameProgress());
  expect(getComputedStyle(extensions).display).toBe('none');
  expect(getComputedStyle(bar).display).not.toBe('none');
  expect(getComputedStyle(run).display).not.toBe('none');
  expect(bar.hasAttribute('data-sc-substitute-extensions')).toBe(false);
  layout.dispose();
  expect(document.querySelector('[data-sc-substitute-extensions]')).toBeNull();
  expect(getComputedStyle(extensions).display).not.toBe('none');
  document.documentElement.removeAttribute('data-sc-substitute-frame');
});

test('queue keeps its original parent, listeners and popover anchor while counts and geometry update', async () => {
  const parent = document.createElement('div');
  const button = document.createElement('button');
  button.dataset.testid = 'queue-overlay-toggle';
  const count = document.createElement('span');
  count.textContent = '3 active';
  button.append(count);
  parent.append(button);
  const frame = document.createElement('header');
  const slot = document.createElement('span');
  frame.append(slot);
  parent.className = 'actionbar-container';
  graphShell().append(parent);
  document.body.append(frame);
  const positions = jest.spyOn(slot, 'getBoundingClientRect').mockReturnValue({
    x: 1200,
    y: 0,
    left: 1200,
    top: 0,
    right: 1240,
    bottom: 30,
    width: 40,
    height: 30,
    toJSON: () => ({ x: 1200, y: 0, width: 40, height: 30 }),
  });
  const open = jest.fn();
  button.addEventListener('click', open);
  const surface = new ComfyGenerationQueueSurface(document, frame, slot);
  expect(button.parentElement).toBe(parent);
  expect(button.style.getPropertyValue('--sc-queue-left')).toBe('1200px');
  positions.mockClear();
  expect(button.querySelector('.sc-generation-queue-badge')?.textContent).toBe('3');
  button.click();
  expect(open).toHaveBeenCalledTimes(1);
  count.textContent = '0 active';
  await Promise.resolve();
  expect(button.querySelector<HTMLElement>('.sc-generation-queue-badge')?.hidden).toBe(true);
  count.textContent = '2 active';
  button.replaceChildren(count);
  await Promise.resolve();
  expect(button.querySelector('.sc-generation-queue-badge')?.textContent).toBe('2');
  // The badge counts the jobs still waiting: the one that is running is not among them.
  const cancel = document.createElement('button');
  cancel.setAttribute('aria-label', 'Cancel current run');
  parent.append(cancel);
  await Promise.resolve();
  expect(button.querySelector('.sc-generation-queue-badge')?.textContent).toBe('1');
  cancel.disabled = true;
  await Promise.resolve();
  expect(button.querySelector('.sc-generation-queue-badge')?.textContent).toBe('2');
  cancel.disabled = false;
  count.textContent = '1 active';
  await Promise.resolve();
  expect(button.querySelector<HTMLElement>('.sc-generation-queue-badge')?.hidden).toBe(true);
  count.textContent = '2 active';
  cancel.remove();
  await Promise.resolve();
  surface.setPalette(false);
  expect(button.dataset.scQueueTheme).toBe('light');
  surface.dispose();
  expect(button.parentElement).toBe(parent);
  expect(button.getAttribute('aria-label')).toBeNull();
  expect(button.textContent).toBe('2 active');
  expect(button.style.getPropertyValue('--sc-queue-left')).toBe('');
  button.click();
  expect(open).toHaveBeenCalledTimes(2);
  expect(positions).not.toHaveBeenCalled();
  positions.mockRestore();
});

test.each(['button', 'group'])(
  'translated %s stays paired with its own toolbar through changes and remount',
  async (shape) => {
    const graph = document.body.appendChild(document.createElement('main'));
    graph.id = 'graph-canvas-container';
    const decoy = document.body.insertBefore(document.createElement('div'), graph);
    const unrelated = decoy.appendChild(document.createElement('button'));
    unrelated.ariaLabel = 'Workflow actions';
    const line = graph.appendChild(document.createElement('section'));
    const breadcrumb = line.appendChild(document.createElement('div'));
    breadcrumb.dataset.testid = 'subgraph-breadcrumb';
    const selector = breadcrumb.appendChild(document.createElement('div'));
    const button = selector.appendChild(document.createElement('button'));
    button.setAttribute('aria-haspopup', 'menu');
    const action = shape === 'group' ? selector : button;
    if (shape === 'group') {
      selector.dataset.testid = 'view-mode-toggle';
      selector.setAttribute('role', 'group');
    }
    const column = line.appendChild(document.createElement('div'));
    const bar = column.appendChild(document.createElement('div'));
    bar.className = 'actionbar-container';
    if (shape === 'group') column.dataset.testid = 'action-bar-card';
    const [frame, progress] = frameProgress();
    for (const label of ['Acciones del flujo de trabajo', 'Workflow actions']) {
      action.setAttribute('aria-label', label);
      const layout = new SubstituteToolbarLayout(document, frame, progress);
      try {
        for (const name of [label, 'Aktionen', 'Workflow actions']) {
          action.setAttribute('aria-label', name);
          await Promise.resolve();
          expect(progress.parentElement).toBe(line);
          expect(document.querySelectorAll('[data-sc-substitute-toolbar-line]')).toHaveLength(1);
          expect(document.querySelector('[data-sc-workflow-selector]')).toBe(selector);
          expect(action.getAttribute('aria-label')).toBe(name);
          expect(decoy.attributes).toHaveLength(0);
        }
      } finally {
        layout.dispose();
      }
      expect(progress.parentElement).toBe(frame);
      expect(
        document.querySelector('[data-sc-substitute-toolbar-line],[data-sc-workflow-selector]'),
      ).toBeNull();
    }
  },
);

test('only a unique live graph receives actions and stale releases cannot erase a successor', async () => {
  const action = document.createElement('button');
  const graph = document.body.appendChild(document.createElement('main'));
  graph.id = 'graph-canvas-container';
  const old = graph.appendChild(document.createElement('div'));
  old.hidden = true;
  const native = old.appendChild(document.createElement('div'));
  native.className = 'actionbar-container';
  native.appendChild(document.createElement('button')).dataset.testid = 'queue-overlay-toggle';
  const bar = graph.appendChild(native.cloneNode(true));
  const outside = document.body.insertBefore(native.cloneNode(true), graph);
  const observe = jest.spyOn(MutationObserver.prototype, 'observe');
  const disconnect = jest.spyOn(MutationObserver.prototype, 'disconnect');
  const dispose = mountToolbarAction('canvas', action);
  const release = mountToolbarAction('canvas', action);
  try {
    dispose();
    expect(action.parentElement).toBe(bar);
    expect(outside.contains(action)).toBe(false);
    old.hidden = false;
    await Promise.resolve();
    expect(toolbarSurface(document)).toBeNull();
    expect(toolbarBinding(document)).toEqual({ status: 'ambiguous', reason: 'bar' });
    expect(action.isConnected).toBe(false);
    old.hidden = true;
    await Promise.resolve();
    expect(action.parentElement).toBe(bar);
    const other = document.body.appendChild(document.createElement('main'));
    other.id = graph.id;
    other.append(native.cloneNode(true));
    await Promise.resolve();
    expect(action.isConnected).toBe(false);
    expect(toolbarBinding(document)).toEqual({ status: 'ambiguous', reason: 'graph' });
    other.remove();
    await Promise.resolve();
    expect(action.parentElement).toBe(bar);
    const walks = jest.spyOn(document, 'querySelectorAll');
    const popup = document.body.appendChild(document.createElement('div'));
    for (let i = 0; i < 200; i++) {
      popup.className = 'choice' + i;
      action.dispatchEvent(new Event('input', { bubbles: true }));
      expect(toolbarSurface(document)?.bar).toBe(bar);
    }
    await Promise.resolve();
    expect(walks).not.toHaveBeenCalled();
    for (let n = 0; n < 50; n++) {
      const next = native.cloneNode(true);
      action.parentElement?.replaceWith(next);
      await Promise.resolve();
      expect(action.parentElement).toBe(next);
      expect(observe.mock.calls.length - disconnect.mock.calls.length).toBe(2);
    }
  } finally {
    release();
    dispose();
  }
  expect(disconnect).toHaveBeenCalledTimes(observe.mock.calls.length);
  old.hidden = false;
  await Promise.resolve();
  expect(action.isConnected).toBe(false);
});

test('a focused late action stays revealed after the frame shrinks and retires with its bar', async () => {
  const original = window.ResizeObserver;
  const observed = new Set<Element>();
  let resize: () => void = () => undefined;
  window.ResizeObserver = class implements ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      resize = () => callback([], this);
    }
    observe(element: Element) {
      observed.add(element);
    }
    unobserve(element: Element) {
      observed.delete(element);
    }
    disconnect() {
      observed.clear();
    }
  };
  try {
    const graph = graphShell();
    const bar = graph.appendChild(document.createElement('section'));
    bar.className = 'actionbar-container';
    const layout = new SubstituteToolbarLayout(document, ...frameProgress());
    const action = bar.appendChild(document.createElement('button'));
    action.scrollIntoView = jest.fn<HTMLElement['scrollIntoView']>();
    Object.defineProperty(bar, 'clientWidth', { value: 962, configurable: true });
    Object.defineProperty(bar, 'scrollWidth', { value: 962 });
    action.focus();
    expect(action.scrollIntoView).not.toHaveBeenCalled();
    Object.defineProperty(bar, 'clientWidth', { value: 418 });
    resize();
    expect(action.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(action);
    const next = bar.cloneNode(false);
    bar.replaceWith(next);
    await Promise.resolve();
    expect([...observed]).toEqual([next]);
    layout.dispose();
    expect(observed.size).toBe(0);
    resize();
    expect(action.scrollIntoView).toHaveBeenCalledTimes(1);
  } finally {
    window.ResizeObserver = original;
  }
});

test('the frame follows a late workspace menu and releases it while the native bar survives', async () => {
  const panel = graphShell().appendChild(document.createElement('div'));
  panel.className = 'p-splitterpanel';
  const menu = panel.appendChild(document.createElement('div'));
  const wrapper = menu.appendChild(document.createElement('div'));
  const line = wrapper.appendChild(document.createElement('div'));
  const actions = line
    .appendChild(document.createElement('div'))
    .appendChild(document.createElement('button'));
  actions.setAttribute('aria-label', 'Workflow actions');
  const bar = line.appendChild(document.createElement('div'));
  bar.className = 'actionbar-container';
  const [frame, progress] = frameProgress();
  const layout = new SubstituteToolbarLayout(document, frame, progress);
  const marker = 'sc-output-workspace-topmenu';
  const rebound = jest.fn();
  const stop = observeToolbar(document, rebound);
  try {
    for (const mounted of [false, true, false, true]) {
      menu.classList.toggle(marker, mounted);
      await Promise.resolve();
      expect(menu.hasAttribute('data-sc-substitute-toolbar-menu')).toBe(mounted);
      expect(panel.hasAttribute('data-sc-substitute-toolbar-panel')).toBe(mounted);
      expect(wrapper.hasAttribute('data-sc-substitute-toolbar-wrapper')).toBe(mounted);
      expect(toolbarSurface(document)?.bar).toBe(bar);
      expect(progress.parentElement).toBe(line);
      expect(rebound).not.toHaveBeenCalled();
    }
  } finally {
    stop();
    layout.dispose();
  }
  menu.classList.remove(marker);
  await Promise.resolve();
  menu.classList.add(marker);
  await Promise.resolve();
  expect(menu.hasAttribute('data-sc-substitute-toolbar-menu')).toBe(false);
  expect(progress.parentElement).toBe(frame);
});

test('a toolbar the host fades back in is taken up as it returns, not once it has faded in', async () => {
  // ComfyUI frontend 1.62 holds its bars inert and transparent, then lets them fade in.
  const holder = graphShell().appendChild(document.createElement('div'));
  holder.setAttribute('inert', '');
  holder.setAttribute('aria-hidden', 'true');
  holder.style.opacity = '0';
  const bar = holder.appendChild(document.createElement('div'));
  bar.className = 'actionbar-container';
  const queue = bar.appendChild(document.createElement('button'));
  queue.dataset.testid = 'queue-overlay-toggle';
  const action = document.createElement('button');
  const release = mountToolbarAction('canvas', action);
  try {
    expect(toolbarSurface(document)).toBeNull();
    expect(action.isConnected).toBe(false);
    holder.removeAttribute('inert');
    holder.setAttribute('aria-hidden', 'false');
    await Promise.resolve();
    expect(toolbarSurface(document)?.bar).toBe(bar);
    expect(bar.contains(action)).toBe(true);
  } finally {
    release();
  }
});

test('a dialog that hides the page behind it from screen readers leaves the toolbar in place', async () => {
  const shell = graphShell();
  const bar = shell.appendChild(document.createElement('div'));
  bar.className = 'actionbar-container';
  const queue = bar.appendChild(document.createElement('button'));
  queue.dataset.testid = 'queue-overlay-toggle';
  const action = document.createElement('button');
  const release = mountToolbarAction('masonry', action);
  const rebound = jest.fn();
  const stop = observeToolbar(document, rebound);
  try {
    // ComfyUI's dialogs and the menu beside Run mark every other part of the page this way.
    shell.setAttribute('aria-hidden', 'true');
    await Promise.resolve();
    expect(toolbarSurface(document)?.bar).toBe(bar);
    expect(bar.contains(action)).toBe(true);
    expect(rebound).not.toHaveBeenCalled();
  } finally {
    stop();
    release();
  }
});
