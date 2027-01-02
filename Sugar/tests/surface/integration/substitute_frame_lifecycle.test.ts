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
/** Prove mode restoration and stable official Fluent tab lifecycles without changing graph state. */
import { graphShell } from '../support/GraphShell.js';
import { beforeAll, afterAll, afterEach, expect, jest, test } from '@jest/globals';
import { Updates } from '@microsoft/fast-element';
import { SubstituteFrameHost } from '../../../frontend/comfyui/ui/surface/frame/SubstituteFrameHost.js';
import { DraggedFiles } from '../../../frontend/comfyui/ui/core/file_drag/DraggedFiles.js';
import { WorkflowTabsView } from '../../../frontend/comfyui/ui/surface/frame/WorkflowTabsView.js';
import { AppOrbView } from '../../../frontend/comfyui/ui/surface/frame/AppOrbView.js';
import { SubstituteFrameView } from '../../../frontend/comfyui/ui/surface/frame/SubstituteFrameView.js';
import { substituteFrameCss } from '../../../frontend/comfyui/ui/surface/frame/SubstituteFrameStyles.js';
import { ContextMenu } from '../../../frontend/comfyui/ui/menus/ContextMenu.js';
import type { ContextMenuEntry } from '../../../frontend/comfyui/ui/menus/ContextMenu.js';
import { WorkflowSessionStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowSessionStore.js';
import { WorkflowOutputActivity } from '../../../frontend/comfyui/ui/execution/application/WorkflowOutputActivity.js';
import { workflowSessionId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import { publishPluginMode } from '../../../frontend/comfyui/ui/core/PluginMode.js';

const internalsDescriptor = Object.getOwnPropertyDescriptor(
  HTMLElement.prototype,
  'attachInternals',
);
beforeAll(() => {
  // JSDOM lacks shadow-root internals; preserve Microsoft's actual bindings and focus group.
  Object.defineProperty(HTMLElement.prototype, 'attachInternals', {
    configurable: true,
    value: function (this: HTMLElement) {
      const host = this;
      return {
        role: null,
        ariaDisabled: null,
        states: new Set<string>(),
        get shadowRoot() {
          return host.shadowRoot;
        },
      };
    },
  });
});
afterAll(() => {
  if (internalsDescriptor)
    Object.defineProperty(HTMLElement.prototype, 'attachInternals', internalsDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, 'attachInternals');
});

afterEach(() => {
  publishPluginMode(document, false);
  document.body.replaceChildren();
  document.head.replaceChildren();
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  jest.restoreAllMocks();
});

/** Flush Microsoft bindings and host surface delivery without elapsed-time sleeps. */
async function settle(): Promise<void> {
  await Updates.next();
  await Promise.resolve();
  await Updates.next();
}

test('mode restores host presentation and preserves native controls, graph, and renderer choice', async () => {
  const setSettingValue = jest.fn(async (_id: string, _value: unknown) => undefined);
  jest.spyOn(AppOrbView.prototype, 'update').mockResolvedValue(undefined);
  const outer = document.createElement('div');
  outer.className = 'workflow-tabs-container';
  const row = document.createElement('div');
  const native = document.createElement('div');
  native.className = 'workflow-tabs-container';
  row.append(native);
  outer.append(row);
  document.body.append(outer);
  const a = workflowSessionId('a');
  const sessions = new WorkflowSessionStore();
  sessions.synchronize([{ sessionId: a, title: 'A', path: 'a' }], a);
  const workflow = { path: 'a', isModified: false };
  const store = {
    openWorkflows: [workflow],
    activeWorkflow: workflow,
    $subscribe: () => () => undefined,
  };
  const graph = { nodes: ['unchanged'] };
  const execute = jest.fn(async () => undefined);
  const app = {
    graph,
    extensionManager: { workflow: store, command: { execute } },
    ui: {
      settings: {
        addSetting: () => undefined,
        getSettingValue: () => false,
        setSettingValue,
      },
    },
  };
  const report = jest.fn();
  const hostColorScheme = { follow: jest.fn(), release: jest.fn() };
  const host = new SubstituteFrameHost({
    stopSending: async () => undefined,
    draggedFiles: new DraggedFiles(),
    backend: {
      canReload: true,
      reload: () => undefined,
      canRestart: true,
      restart: () => undefined,
    },
    document,
    app,
    sessions,
    readHostWorkflow: (id) => (id === a ? workflow : null),
    hostColorScheme,
    activity: new WorkflowOutputActivity(),
    progress: {
      readActive: () => null,
      read: () => ({ visible: false, workflow: 0, sampler: 0 }),
      subscribe: () => () => undefined,
    },
    palette: { theme: { color: '#479ef5', dark: true }, subscribe: () => () => undefined },
    stackControls: () => ({
      available: true,
      action: 'collapse',
      activate: async () => undefined,
      menu: () => [],
      subscribe: () => () => undefined,
    }),
    report,
    diagnose: () => undefined,
    openOverrides: () => undefined,
    setOverridesInline: () => undefined,
    jobSeedAdoption: () => () => 0,
    confirm: async () => true,
  });
  host.setup();
  expect(document.querySelector('.sc-substitute-frame')).toBeNull();
  host.mode.setEnabled(true);
  await settle();
  expect(row.hasAttribute('data-sc-frame-native')).toBe(true);
  const frame = document.querySelector('.sc-substitute-frame');
  frame?.querySelector<HTMLElement>('[aria-label="Application menu"]')?.click();
  // Comfy's own workflow files first, then projects; exporting is offered once, as a project entry.
  expect(
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((item) =>
      item.textContent?.trim(),
    ),
  ).toEqual([
    'Workflow start page',
    'Open workflow',
    'Save',
    'Save as',
    'Open Sugar Script...',
    'Save Sugar Script',
    'Save Sugar Script As...',
    'Export to Comfy Workflow...',
    'Reload frontend',
    'Restart ComfyUI',
    'Console',
    'Extensions',
    'Settings',
  ]);
  const extensions = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent?.trim() === 'Extensions',
  );
  expect(extensions).toBeDefined();
  extensions?.click();
  await settle();
  expect(execute).toHaveBeenCalledWith('Comfy.Manager.CustomNodesManager.ShowCustomNodesMenu');
  expect(document.querySelector('[role="menu"]')).toBeNull();
  const popup = document.createElement('div');
  popup.setAttribute('role', 'listbox');
  document.body.append(popup);
  await settle();
  expect(document.querySelector('.sc-substitute-frame')).toBe(frame);
  expect(app.graph).toBe(graph);
  const write = jest.spyOn(document.documentElement, 'setAttribute');
  sessions.synchronize([{ sessionId: a, title: 'Renamed', path: 'a' }], a);
  await settle();
  expect(write).not.toHaveBeenCalledWith('data-sc-substitute-frame', '');
  write.mockRestore();
  const bar = document.createElement('div');
  bar.className = 'actionbar-container';
  const nativeToggle = document.createElement('button');
  nativeToggle.textContent = 'Native toggle';
  bar.append(nativeToggle);
  graphShell().append(bar);
  const auxiliary = frame?.querySelector<HTMLElement>('.sc-orb-actions');
  expect(auxiliary?.hidden).toBe(false);
  publishPluginMode(document, true);
  await settle();
  expect(auxiliary?.hidden).toBe(true);
  expect(auxiliary?.parentElement).toBe(frame);
  expect(auxiliary && getComputedStyle(auxiliary).display).toBe('none');
  expect(bar.querySelector('.sc-orb-actions')).toBeNull();
  const gear = bar.querySelector<HTMLElement>('.sc-plugin-settings');
  const generation = bar.querySelector('.sc-generation-strip');
  expect(gear?.getAttribute('aria-label')).toBe('Application menu');
  expect(bar.firstElementChild?.firstElementChild).toBe(gear);
  expect(bar.hasAttribute('data-sc-style-theme-root')).toBe(true);
  expect(bar.hasAttribute('data-sc-theme')).toBe(true);
  expect(generation).not.toBeNull();
  expect(
    gear
      ?.querySelector<HTMLElement>('.sc-application-gear')
      ?.style.getPropertyValue('--sc-application-glyph'),
  ).toContain('/orb/settings.svg');
  expect(gear?.textContent).not.toContain('\u2699');
  expect(document.querySelector('.sc-app-orb')).toBeNull();
  expect(frame?.querySelector('[data-orb-adjacent]')).toBeNull();
  expect(nativeToggle.parentElement).toBe(bar);
  host.mode.setEnabled(false);
  await settle();
  expect(document.querySelector('.sc-substitute-frame')).toBe(frame);
  const replacement = document.createElement('div');
  replacement.className = 'actionbar-container';
  bar.replaceWith(replacement);
  await settle();
  expect(replacement.querySelector('.sc-plugin-settings')).toBe(gear);
  expect(bar.hasAttribute('data-sc-style-theme-root')).toBe(false);
  expect(bar.hasAttribute('data-sc-theme')).toBe(false);
  expect(replacement.hasAttribute('data-sc-theme')).toBe(true);
  expect(replacement.querySelector('.sc-generation-strip')).toBe(generation);
  gear?.click();
  await settle();
  expect(document.querySelector('[role="menu"][aria-label="Application menu"]')).not.toBeNull();
  gear?.click();
  host.mode.setEnabled(true);
  publishPluginMode(document, false);
  await settle();
  expect(frame?.querySelector('.sc-app-orb')).toBe(gear);
  expect(frame?.querySelector('.sc-orb-actions')).toBe(auxiliary);
  expect(auxiliary?.hidden).toBe(false);
  expect(auxiliary && getComputedStyle(auxiliary).display).toBe('flex');
  expect(auxiliary?.querySelectorAll('[data-sc-button]')).toHaveLength(2);
  expect(frame?.querySelector('.sc-generation-strip')).toBe(generation);
  expect(replacement.hasAttribute('data-sc-plugin-toolbar')).toBe(false);
  expect(replacement.hasAttribute('data-sc-style-theme-root')).toBe(false);
  expect(replacement.hasAttribute('data-sc-theme')).toBe(false);
  host.mode.setEnabled(false);
  await settle();
  expect(row.hasAttribute('data-sc-frame-native')).toBe(false);
  expect(native.parentElement).toBe(row);
  expect(document.querySelector('.sc-substitute-frame')).toBeNull();
  expect(document.documentElement.hasAttribute('data-sc-substitute-frame')).toBe(false);
  expect(outer.hasAttribute('data-sc-desktop-frame-host')).toBe(false);
  expect(host.readDesktopFrame()).toBeNull();
  const configured = host.configureDesktopFrame({
    schemaVersion: 1,
    captionWidth: 138,
    titlebarHeight: 34,
    darkTheme: true,
  });
  expect(configured.mounted).toBe(true);
  expect(hostColorScheme.follow).toHaveBeenLastCalledWith(true);
  host.configureDesktopFrame({
    schemaVersion: 1,
    captionWidth: 138,
    titlebarHeight: 34,
    darkTheme: false,
  });
  expect(hostColorScheme.follow).toHaveBeenLastCalledWith(false);
  host.configureDesktopFrame({
    schemaVersion: 1,
    captionWidth: 138,
    titlebarHeight: 34,
    darkTheme: true,
  });
  expect(hostColorScheme.follow).toHaveBeenCalledTimes(3);
  expect(outer.hasAttribute('data-sc-desktop-frame-host')).toBe(true);
  const desktopFrame = document.querySelector('.sc-substitute-frame');
  host.mode.setEnabled(false);
  await settle();
  expect(host.mode.enabled).toBe(true);
  expect(document.querySelector('.sc-substitute-frame')).toBe(desktopFrame);
  expect(host.readDesktopFrame()?.mounted).toBe(true);
  expect(outer.style.getPropertyValue('--sc-native-caption-width')).toBe('138px');
  expect(app.graph).toBe(graph);
  // The first desktop configuration applied the desktop defaults once; later ones did not.
  expect(setSettingValue.mock.calls).toEqual([
    ['SugarCubes.Appearance.VisualStyle', 'fluent'],
    ['Comfy.VueNodes.Enabled', true],
    ['SugarCubes.Desktop.PresentationDefaults', 1],
  ]);
  expect(report).not.toHaveBeenCalled();
  expect(hostColorScheme.release).not.toHaveBeenCalled();
  host.dispose();
  expect(hostColorScheme.release).toHaveBeenCalledTimes(1);
  expect(host.readDesktopFrame()).toBeNull();
  expect(document.documentElement.hasAttribute('data-sc-desktop-frame-surface')).toBe(false);
});

test('literal titles and keyed tabs survive reorder and activity refresh without replaying shimmer', async () => {
  const a = workflowSessionId('a');
  const b = workflowSessionId('b');
  const actions = {
    activate: jest.fn(),
    close: jest.fn(),
    menu: async () => [],
    reorder: jest.fn(),
    create: jest.fn(),
    reopen: jest.fn(),
    reopenAvailable: () => false,
    report: jest.fn(),
  };
  const viewport = document.createElement('div');
  const view = new WorkflowTabsView(document, actions, viewport);
  viewport.append(view.element);
  document.body.append(viewport);
  const tabs = [
    { id: a, title: '<img src=x onerror=bad()>', modified: false, selected: true },
    { id: b, title: 'B', modified: false, selected: false },
  ];
  view.update(tabs, (id) => id === b);
  await settle();
  const first = document.getElementById(`sc-workflow-${a}`)!;
  const unread = document.getElementById(`sc-workflow-${b}`)!;
  expect(first.querySelector('img')).toBeNull();
  expect(first.textContent).toContain(tabs[0]!.title);
  expect(view.element.activeid).toBe(first.id);
  expect(unread.hasAttribute('data-shimmer')).toBe(true);
  unread.dispatchEvent(new Event('animationend'));
  view.update([...tabs].reverse(), (id) => id === b);
  await settle();
  expect(document.getElementById(`sc-workflow-${a}`)).toBe(first);
  expect(view.element.activeid).toBe(first.id);
  expect(unread.hasAttribute('data-unread')).toBe(true);
  expect(unread.hasAttribute('data-shimmer')).toBe(false);
  first.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
  );
  expect(actions.reorder).toHaveBeenCalledWith(1, 0);
  view.dispose();
});

test('background restored tabs never activate a workflow before Comfy loads its selected graph', async () => {
  const viewport = document.createElement('div');
  const actions = {
    activate: jest.fn(),
    close: jest.fn(),
    menu: async () => [],
    reorder: jest.fn(),
    create: jest.fn(),
    reopen: jest.fn(),
    reopenAvailable: () => false,
    report: jest.fn(),
  };
  const view = new WorkflowTabsView(document, actions, viewport);
  viewport.append(view.element);
  document.body.append(viewport);
  const wan = workflowSessionId('WAN');
  const anima = workflowSessionId('Anima');
  const tabs = [
    { id: wan, title: 'WAN', modified: false, selected: false },
    { id: anima, title: 'Anima', modified: false, selected: false },
  ];
  view.update(tabs, () => false);
  await settle();
  expect(actions.activate).not.toHaveBeenCalled();

  view.update(
    tabs.map((tab) => ({ ...tab, selected: tab.id === anima })),
    () => false,
  );
  await settle();
  expect(view.element.activeid).toBe(`sc-workflow-${anima}`);
  expect(actions.activate).not.toHaveBeenCalled();

  const target = document.getElementById(`sc-workflow-${wan}`)!;
  target.focus();
  target.click();
  expect(actions.activate).toHaveBeenCalledTimes(1);
  expect(actions.activate).toHaveBeenCalledWith(wan);

  view.update(
    tabs.map((tab) => ({ ...tab, selected: tab.id === wan })),
    () => false,
  );
  await settle();
  const next = document.getElementById(`sc-workflow-${anima}`)!;
  next.click();
  expect(actions.activate).toHaveBeenCalledTimes(2);
  expect(actions.activate).toHaveBeenLastCalledWith(anima);
  next.querySelector<HTMLElement>('.sc-workflow-close')!.click();
  expect(actions.close).toHaveBeenCalledWith(anima);
  expect(actions.activate).toHaveBeenCalledTimes(2);
  view.dispose();
});

test('unchanged workflow activity performs no tab scroll geometry reads', () => {
  const viewport = document.createElement('div');
  const readScroll = jest.fn(() => 0);
  Object.defineProperty(viewport, 'scrollLeft', { get: readScroll, set: () => undefined });
  const view = new WorkflowTabsView(
    document,
    {
      activate: jest.fn(),
      close: jest.fn(),
      menu: async () => [],
      reorder: jest.fn(),
      create: jest.fn(),
      reopen: jest.fn(),
      reopenAvailable: () => false,
      report: jest.fn(),
    },
    viewport,
  );
  viewport.append(view.element);
  document.body.append(viewport);
  const tab = { id: workflowSessionId('typing'), title: 'Prompt', modified: true, selected: true };
  view.update([tab], () => false);
  readScroll.mockClear();
  view.update([{ ...tab }], () => false);
  expect(readScroll).not.toHaveBeenCalled();
  view.update([{ ...tab, title: 'Renamed' }], () => false);
  expect(view.element.textContent).toContain('Renamed');
  view.dispose();
});

test('frame actions retain stack policy, settings access, override anchor and unread mount state', async () => {
  jest.spyOn(AppOrbView.prototype, 'update').mockResolvedValue(undefined);
  const command = jest.fn();
  const openOverrides = jest.fn();
  let compact = true;
  let empty = false;
  let available = false;
  let refresh = (): void => undefined;
  const activate = jest.fn(async () => {
    compact = !compact;
    refresh();
  });
  const stop = jest.fn();
  const view = new SubstituteFrameView(document, {
    backend: {
      canReload: false,
      reload: () => undefined,
      canRestart: false,
      restart: () => undefined,
    },
    sidebar: { tabs: () => [], toggle: jest.fn() },
    workflows: {
      activate: jest.fn(),
      close: jest.fn(),
      menu: async () => [],
      reorder: jest.fn(),
      create: jest.fn(),
      reopen: jest.fn(),
      reopenAvailable: () => false,
      report: jest.fn(),
    },
    command,
    openOverrides,
    report: jest.fn(),
    stack: {
      get available() {
        return available;
      },
      get action() {
        return empty ? 'add' : compact ? 'expand' : 'collapse';
      },
      activate,
      menu: () => [{ label: 'Show Cube stack', checked: true }],
      subscribe: (listener) => {
        refresh = listener;
        return stop;
      },
    },
  });
  document.body.append(view.element);
  const stack = view.element.querySelector<HTMLElement>('[aria-label="Expand Cube stack"]')!;
  expect(stack.hasAttribute('disabled')).toBe(true);
  stack.click();
  await settle();
  expect(activate).not.toHaveBeenCalled();
  expect(compact).toBe(true);
  available = true;
  refresh();
  await settle();
  expect(stack.hasAttribute('disabled')).toBe(false);
  stack.click();
  await settle();
  expect(activate).toHaveBeenCalledTimes(1);
  expect(stack.getAttribute('aria-label')).toBe('Collapse Cube stack');
  empty = true;
  refresh();
  expect(stack.getAttribute('aria-label')).toBe('Add Cube');
  expect(stack.getAttribute('aria-haspopup')).toBe('dialog');
  expect(stack.hasAttribute('aria-pressed')).toBe(false);
  expect(stack.querySelector<HTMLElement>('[data-sugarcubes-add-cube-icon]')?.style.display).toBe(
    '',
  );
  expect(stack.querySelector<HTMLElement>('.sc-orb-stack-icon')?.style.display).toBe('none');
  const addIcon = stack.querySelector<HTMLElement>('[data-sugarcubes-add-cube-icon]')!;
  const scale = Number(addIcon.style.transform.match(/^scale\(([^)]+)\)$/)?.[1]);
  expect(19 * scale).toBeCloseTo(13);
  expect(addIcon.style.left).toBe('5px');
  expect(addIcon.style.top).toBe('18.5px');
  empty = false;
  refresh();
  expect(stack.getAttribute('aria-label')).toBe('Collapse Cube stack');
  expect(stack.hasAttribute('aria-haspopup')).toBe(false);
  const open = jest.spyOn(ContextMenu.prototype, 'open');
  stack.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  expect(open.mock.calls.at(-1)?.[0].entries[0]?.label).toBe('Show Cube stack');
  const pin = view.element.querySelector<HTMLElement>('[aria-label="Set Global Override"]')!;
  expect(pin.querySelector('.sc-orb-chevron')?.getAttribute('aria-hidden')).toBe('true');
  pin.click();
  expect(openOverrides).toHaveBeenCalledWith(pin);
  view.element.querySelector<HTMLElement>('.sc-app-orb')!.click();
  const settings = open.mock.calls.at(-1)?.[0].entries.find((entry) => entry.label === 'Settings');
  expect(settings?.separator).not.toBe(true);
  settings?.select?.();
  expect(command).toHaveBeenCalledWith('Comfy.ShowSettingsDialog');
  const id = workflowSessionId('unread');
  const tabs = [{ id, title: 'Unread', modified: false, selected: false }];
  view.update(tabs, () => true);
  await settle();
  const tab = document.getElementById(`sc-workflow-${id}`)!;
  expect(tab.hasAttribute('data-unread')).toBe(true);
  expect(tab.hasAttribute('data-shimmer')).toBe(false);
  view.update(tabs, () => false);
  view.update(tabs, () => true);
  expect(tab.hasAttribute('data-shimmer')).toBe(true);
  view.dispose();
  expect(stop).toHaveBeenCalledTimes(1);
});

test('overflow activation reveals the selected tab and activity preserves deliberate scrolling', async () => {
  const ids = ['a', 'b', 'c'].map(workflowSessionId);
  const viewport = document.createElement('div');
  const view = new WorkflowTabsView(
    document,
    {
      activate: jest.fn(),
      close: jest.fn(),
      menu: async () => [],
      reorder: jest.fn(),
      create: jest.fn(),
      reopen: jest.fn(),
      reopenAvailable: () => false,
      report: jest.fn(),
    },
    viewport,
  );
  viewport.append(view.element);
  document.body.append(viewport);
  Object.defineProperty(viewport, 'clientWidth', { configurable: true, value: 280 });
  const tabs = ids.map((id, index) => ({
    id,
    title: String(index),
    modified: false,
    selected: index === 2,
  }));
  view.update(tabs, () => false);
  view.resize(tabs.map(() => 180));
  await settle();
  expect(viewport.scrollLeft).toBe(260);
  viewport.scrollLeft = 0;
  view.update(tabs, () => true);
  expect(viewport.scrollLeft).toBe(0);
  view.update(
    tabs.map((tab, index) => ({ ...tab, selected: index === 1 })),
    () => false,
  );
  expect(viewport.scrollLeft).toBe(80);
  view.update(
    tabs.map((tab, index) => ({ ...tab, selected: index === 0 })),
    () => false,
  );
  expect(viewport.scrollLeft).toBe(0);
  view.dispose();
});

test('new-workflow control follows the tabs and overflow appears only when the strip does not fit', async () => {
  jest.spyOn(AppOrbView.prototype, 'update').mockResolvedValue(undefined);
  const style = document.createElement('style');
  style.textContent = substituteFrameCss;
  document.head.append(style);
  const create = jest.fn();
  const activate = jest.fn();
  const view = new SubstituteFrameView(document, {
    backend: {
      canReload: false,
      reload: () => undefined,
      canRestart: false,
      restart: () => undefined,
    },
    sidebar: { tabs: () => [], toggle: jest.fn() },
    workflows: {
      activate,
      close: jest.fn(),
      menu: async () => [],
      reorder: jest.fn(),
      create,
      reopen: jest.fn(),
      reopenAvailable: () => false,
      report: jest.fn(),
    },
    command: jest.fn(),
    openOverrides: jest.fn(),
    report: jest.fn(),
    stack: {
      available: true,
      action: 'expand',
      activate: async () => undefined,
      menu: () => [],
      subscribe: () => () => undefined,
    },
  });
  document.body.append(view.element);
  let width = 1200;
  Object.defineProperty(view.element, 'clientWidth', { configurable: true, get: () => width });
  const tabs = ['a', 'b', 'c', 'd'].map((key, index) => ({
    id: workflowSessionId(key),
    title: key,
    selected: index === 0,
    modified: false,
  }));
  view.update(tabs, () => false);
  await settle();
  const add = view.element.querySelector<HTMLElement>('[aria-label="New workflow"]')!;
  const overflow = view.element.querySelector<HTMLElement>('[aria-label="More workflows"]')!;
  expect(overflow.hidden).toBe(true);
  expect(getComputedStyle(add).width).toBe('32px');
  expect(getComputedStyle(add).height).toBe('24px');
  expect(getComputedStyle(add).minHeight).toBe('24px');
  expect(getComputedStyle(add).marginLeft).toBe('3px');
  expect(add.textContent).toBe('');
  // The plus is the vendored Fluent icon, never a hand-drawn SVG.
  expect(add.querySelector('svg')).toBeNull();
  const plus = add.querySelector<HTMLElement>('[data-sc-fluent-icon]');
  expect(plus?.dataset.scFluentIcon).toBe('add');
  expect(plus?.getAttribute('aria-hidden')).toBe('true');
  expect(add.getAttribute('aria-label')).toBe('New workflow');
  expect(add.parentElement).toBe(view.element);
  expect(view.element.querySelector('.sc-workflow-strip')?.contains(add)).toBe(false);
  expect(
    view.element.querySelector('.sc-workflow-strip')?.hasAttribute('data-sc-scrollbar-managed'),
  ).toBe(true);
  expect(view.element.querySelector('[role="scrollbar"]')).toBeNull();
  add.click();
  expect(create).toHaveBeenCalledTimes(1);
  width = 500;
  window.dispatchEvent(new Event('resize'));
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  expect(overflow.hidden).toBe(false);
  overflow.click();
  expect(document.querySelector('[role="menu"]')).not.toBeNull();
  width = 1200;
  window.dispatchEvent(new Event('resize'));
  await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  expect(overflow.hidden).toBe(true);
  expect(document.querySelector('[role="menu"]')).toBeNull();
  width = 500;
  view.update(tabs.slice(0, 1), () => false);
  expect(overflow.hidden).toBe(true);
  view.update([], () => false);
  expect(add.isConnected).toBe(true);
  expect(overflow.hidden).toBe(true);
  view.dispose();
});

test('condensed selection and both wheel axes use allocated geometry without rebuilding tabs', async () => {
  const viewport = document.createElement('div');
  const view = new WorkflowTabsView(
    document,
    {
      activate: jest.fn(),
      close: jest.fn(),
      menu: async () => [],
      reorder: jest.fn(),
      create: jest.fn(),
      reopen: jest.fn(),
      reopenAvailable: () => false,
      report: jest.fn(),
    },
    viewport,
  );
  viewport.append(view.element);
  document.body.append(viewport);
  Object.defineProperty(viewport, 'clientWidth', { value: 200 });
  Object.defineProperty(viewport, 'scrollWidth', { value: 480 });
  view.resize([120, 120, 120, 120]);
  const tabs = ['a', 'b', 'c', 'd'].map((key, index) => ({
    id: workflowSessionId(key),
    title: key,
    selected: index === 3,
    modified: false,
  }));
  view.update(tabs, () => false);
  await settle();
  expect(viewport.scrollLeft).toBe(280);
  const control = view.element.firstElementChild;
  expect(view.element.activeid).toBe(`sc-workflow-${tabs[3]!.id}`);
  viewport.scrollLeft = 0;
  const vertical = new WheelEvent('wheel', { deltaY: 2, deltaMode: 1, cancelable: true });
  viewport.dispatchEvent(vertical);
  expect(vertical.defaultPrevented).toBe(true);
  expect(viewport.scrollLeft).toBe(32);
  viewport.dispatchEvent(new WheelEvent('wheel', { deltaX: 45, deltaY: 1, cancelable: true }));
  expect(viewport.scrollLeft).toBe(77);
  viewport.dispatchEvent(new WheelEvent('wheel', { deltaY: -1, deltaMode: 2, cancelable: true }));
  expect(viewport.scrollLeft).toBe(-123);
  view.update(tabs, () => true);
  expect(view.element.firstElementChild).toBe(control);
  view.dispose();
});

test('tab menus retain the inactive target and use shared rendering and outside dismissal', async () => {
  const viewport = document.createElement('div');
  const actions = {
    activate: jest.fn(),
    close: jest.fn(),
    reorder: jest.fn(),
    create: jest.fn(),
    reopen: jest.fn(),
    reopenAvailable: () => false,
    report: jest.fn(),
    menu: jest.fn(async () => [
      { label: '<img src=x>', disabled: true },
      { label: 'Close Other Tabs', select: jest.fn() },
    ]),
  };
  const view = new WorkflowTabsView(document, actions, viewport);
  viewport.append(view.element);
  document.body.append(viewport);
  const ids = ['active', 'inactive'].map(workflowSessionId);
  view.update(
    ids.map((id, index) => ({ id, title: String(id), selected: index === 0, modified: false })),
    () => false,
  );
  await settle();
  const target = document.getElementById(`sc-workflow-${ids[1]}`)!;
  for (const type of ['pointerdown', 'mousedown']) {
    const press = new MouseEvent(type, { button: 2, bubbles: true, cancelable: true });
    target.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
  }
  target.dispatchEvent(
    new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 20 }),
  );
  await settle();
  expect(actions.menu).toHaveBeenCalledWith(ids[1]);
  expect(actions.activate).not.toHaveBeenCalled();
  const menu = document.querySelector('[role="menu"]')!;
  expect(menu.classList.contains('sc-context-menu')).toBe(true);
  expect(menu.textContent).toContain('<img src=x>');
  expect(menu.querySelector('img')).toBeNull();
  expect(menu.querySelector('[aria-disabled="true"]')).not.toBeNull();
  // Every tab's menu ends with the undo for a close, after the host's own actions.
  const labels = [...menu.querySelectorAll('[role="menuitem"]')].map((row) => row.textContent);
  expect(labels.at(-1)).toBe('Reopen Closed Workflow');
  target.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(actions.activate).not.toHaveBeenCalled();
  view.dispose();
});

test.each(['dismiss', 'remove', 'dispose'] as const)(
  'late native action delivery cannot reopen a menu after %s',
  async (end) => {
    const viewport = document.createElement('div');
    let deliver: (entries: readonly ContextMenuEntry[]) => void = () => undefined;
    const pending = new Promise<readonly ContextMenuEntry[]>((resolve) => {
      deliver = resolve;
    });
    const view = new WorkflowTabsView(
      document,
      {
        activate: jest.fn(),
        close: jest.fn(),
        reorder: jest.fn(),
        create: jest.fn(),
        reopen: jest.fn(),
        reopenAvailable: () => false,
        report: jest.fn(),
        menu: () => pending,
      },
      viewport,
    );
    viewport.append(view.element);
    document.body.append(viewport);
    const id = workflowSessionId('pending');
    view.update([{ id, title: 'Pending', selected: true, modified: false }], () => false);
    await settle();
    document
      .getElementById(`sc-workflow-${id}`)!
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    if (end === 'dismiss')
      document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    else if (end === 'remove') view.update([], () => false);
    else view.dispose();
    deliver([{ label: 'Late action' }]);
    await settle();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    if (end !== 'dispose') view.dispose();
  },
);

test('a tab row that holds the native strip directly keeps the row, hides the strip and mounts the frame in the row', async () => {
  jest.spyOn(AppOrbView.prototype, 'update').mockResolvedValue(undefined);
  const overlay = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'workflow-tabs-container';
  const native = document.createElement('div');
  native.className = 'workflow-tabs-container';
  const corner = document.createElement('div');
  corner.dataset.testid = 'topbar-comfy-menu-corner';
  row.append(corner, native);
  overlay.append(row);
  document.body.append(overlay);
  const a = workflowSessionId('a');
  const sessions = new WorkflowSessionStore();
  sessions.synchronize([{ sessionId: a, title: 'A', path: 'a' }], a);
  const workflow = { path: 'a', isModified: false };
  const store = {
    openWorkflows: [workflow],
    activeWorkflow: workflow,
    $subscribe: () => () => undefined,
  };
  const host = new SubstituteFrameHost({
    stopSending: async () => undefined,
    draggedFiles: new DraggedFiles(),
    backend: {
      canReload: false,
      reload: () => undefined,
      canRestart: false,
      restart: () => undefined,
    },
    document,
    app: {
      graph: {},
      extensionManager: { workflow: store, command: { execute: async () => undefined } },
      ui: {
        settings: {
          addSetting: () => undefined,
          getSettingValue: () => false,
          setSettingValue: async () => undefined,
        },
      },
    },
    sessions,
    readHostWorkflow: (id) => (id === a ? workflow : null),
    hostColorScheme: { follow: jest.fn(), release: jest.fn() },
    activity: new WorkflowOutputActivity(),
    progress: {
      readActive: () => null,
      read: () => ({ visible: false, workflow: 0, sampler: 0 }),
      subscribe: () => () => undefined,
    },
    palette: { theme: { color: '#479ef5', dark: true }, subscribe: () => () => undefined },
    stackControls: () => ({
      available: true,
      action: 'collapse',
      activate: async () => undefined,
      menu: () => [],
      subscribe: () => () => undefined,
    }),
    report: jest.fn(),
    diagnose: () => undefined,
    openOverrides: () => undefined,
    setOverridesInline: () => undefined,
    jobSeedAdoption: () => () => 0,
    confirm: async () => true,
  });
  host.setup();
  host.mode.setEnabled(true);
  await settle();
  expect(row.hasAttribute('data-sc-frame-native')).toBe(false);
  expect(native.hasAttribute('data-sc-frame-native')).toBe(true);
  expect(getComputedStyle(corner).display).toBe('none');
  expect(document.querySelector('.sc-substitute-frame')?.parentElement).toBe(row);
  host.mode.setEnabled(false);
  await settle();
  expect(native.hasAttribute('data-sc-frame-native')).toBe(false);
  expect(getComputedStyle(corner).display).not.toBe('none');
  expect(document.querySelector('.sc-substitute-frame')).toBeNull();
  host.dispose();
});
