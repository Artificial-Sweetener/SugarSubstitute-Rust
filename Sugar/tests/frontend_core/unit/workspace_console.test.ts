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
/** Prove the console reads ComfyUI's output, shows it as the Python console did, and routes by mode. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { parseAnsiLine, plainAnsiLine } from '../../../frontend/comfyui/ui/console/AnsiText.js';
import { readLogLines } from '../../../frontend/comfyui/ui/console/ComfyLogFeed.js';
import {
  CONSOLE_LINE_LIMIT,
  ConsolePanel,
} from '../../../frontend/comfyui/ui/console/ConsolePanel.js';
import {
  COMFY_LOGS_COMMAND,
  ComfyConsoleBinding,
} from '../../../frontend/comfyui/ui/console/ComfyConsoleBinding.js';
import { WorkspaceConsole } from '../../../frontend/comfyui/ui/console/WorkspaceConsole.js';
import { sugarCubesCommandRegistration } from '../../../frontend/comfyui/ui/SugarCubesCommands.js';

afterEach(() => {
  document.body.replaceChildren();
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  localStorage.clear();
});

test('colours ANSI output in the Python console palette and drops other control sequences', () => {
  const line = '\u001b[32mloaded\u001b[0m in \u001b[1;31m3.2s\u001b[0m\u001b[2K';
  expect(parseAnsiLine(line)).toEqual([
    { text: 'loaded', color: '#33d17a', bold: false },
    { text: ' in ', color: null, bold: false },
    { text: '3.2s', color: '#f66151', bold: true },
  ]);
  expect(plainAnsiLine(line)).toBe('loaded in 3.2s');
});

test('reads every line of a log payload and ignores anything malformed', () => {
  expect(
    readLogLines({ entries: [{ t: 1, m: 'one\r\ntwo\n' }, { m: 3 }, null, { m: 'three' }] }),
  ).toEqual(['one', 'two', 'three']);
  expect(readLogLines(null)).toEqual([]);
});

test('the panel shows text literally, keeps its last lines, copies plain text and clears', () => {
  const copied: string[] = [];
  const panel = new ConsolePanel(
    document,
    (text) => copied.push(text),
    () => undefined,
  );
  document.body.append(panel.element);
  panel.append(['<img src=x onerror=alert(1)>', '\u001b[33mwarn\u001b[0m']);
  const output = panel.element.querySelector('.sc-console__output');
  expect(output?.querySelector('img')).toBeNull();
  expect(output?.textContent).toContain('<img src=x onerror=alert(1)>');
  expect(panel.element.querySelector('.sc-console__title')?.textContent).toBe('Comfy Console');
  panel.element.querySelector<HTMLButtonElement>('[aria-label="Copy all output"]')?.click();
  expect(copied).toEqual(['<img src=x onerror=alert(1)>\nwarn']);
  panel.append(
    Array.from({ length: CONSOLE_LINE_LIMIT + 5 }, (_, index) => `line ${String(index)}`),
  );
  expect(output?.childElementCount).toBe(CONSOLE_LINE_LIMIT);
  expect(output?.firstElementChild?.textContent).toBe('line 5');
  panel.element.querySelector<HTMLButtonElement>('[aria-label="Clear output"]')?.click();
  expect(output?.childElementCount).toBe(0);
  expect(panel.text()).toBe('');
});

/** The failure ComfyUI's API client raises for a request nothing answered. */
const unanswered = () => Object.assign(new Error('Network Error'), { isAxiosError: true });

/** A ComfyUI API client whose log feed is driven by the test. */
function logApi() {
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const on = (type: string) => {
    const known = listeners.get(type) ?? new Set<(event: Event) => void>();
    listeners.set(type, known);
    return known;
  };
  const raise = (type: string, detail: unknown) => {
    for (const listener of on(type)) listener(new CustomEvent(type, { detail }));
  };
  const api = {
    away: false,
    kept: [{ t: '2026-01-01T00:00:00.100000', m: 'kept line' }],
    /** Whether this ComfyUI streams its output to the page. */
    streaming: false,
    subscribed: [] as boolean[],
    getRawLogs: async () => {
      if (api.away) throw unanswered();
      return { entries: [...api.kept] };
    },
    subscribeLogs: async (enabled: boolean) => {
      if (api.away) throw unanswered();
      api.streaming = enabled;
      api.subscribed.push(enabled);
    },
    addEventListener: (type: string, listener: (event: Event) => void) => on(type).add(listener),
    removeEventListener: (type: string, listener: (event: Event) => void) =>
      on(type).delete(listener),
    /** Write one line as ComfyUI does: keep it, and stream it to a subscribed page. */
    write: (at: string, message: string) => {
      const entry = { t: at, m: message };
      api.kept.push(entry);
      if (api.streaming) raise('logs', { entries: [entry] });
    },
    /** End this ComfyUI: what it kept and who listened is gone with it. */
    stop: () => {
      api.away = true;
      api.kept = [];
      api.streaming = false;
    },
    /** Start another ComfyUI, which the page's connection finds. */
    start: () => {
      api.away = false;
      raise('reconnected', null);
    },
  };
  return api;
}

/** The frame's console over a driven log feed, with every failure it reports. */
function frameConsole(api: ReturnType<typeof logApi>) {
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  const host = document.createElement('div');
  document.body.append(host);
  const failures: unknown[] = [];
  const console = new WorkspaceConsole({
    document,
    app: { api, extensionManager: { command: { execute: jest.fn() } } },
    getHost: () => host,
    reserve: () => undefined,
    report: (error) => failures.push(error),
  });
  console.setup();
  const lines = () =>
    [...host.querySelectorAll('.sc-console__line')].map((line) => line.textContent);
  return { console, failures, lines };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('an open console goes on with the output of the ComfyUI that comes back', async () => {
  const api = logApi();
  const { console, failures, lines } = frameConsole(api);
  console.toggle();
  await settle();
  api.write('2026-01-01T00:00:01', 'before the restart');
  api.stop();
  await settle();
  api.write('2026-01-01T00:00:09', 'starting again');
  api.start();
  await settle();
  api.write('2026-01-01T00:00:10', 'after the restart');
  expect(lines()).toEqual([
    'kept line',
    'before the restart',
    'starting again',
    'after the restart',
  ]);
  expect(failures).toEqual([]);
  console.dispose();
});

test('a connection that only dropped repeats no line of the console', async () => {
  const api = logApi();
  const { console, lines } = frameConsole(api);
  console.toggle();
  await settle();
  api.write('2026-01-01T00:00:01', 'one');
  // ComfyUI forgets a page whose connection ends, and writes on meanwhile.
  api.streaming = false;
  api.write('2026-01-01T00:00:01', 'two');
  api.start();
  await settle();
  api.write('2026-01-01T00:00:02', 'three');
  expect(lines()).toEqual(['kept line', 'one', 'two', 'three']);
  console.dispose();
});

test('opening and closing the console while ComfyUI is away reports nothing', async () => {
  const api = logApi();
  api.stop();
  const { console, failures, lines } = frameConsole(api);
  console.toggle();
  await settle();
  console.toggle();
  await settle();
  console.toggle();
  await settle();
  expect(failures).toEqual([]);
  api.write('2026-01-01T00:00:09', 'starting again');
  api.start();
  await settle();
  expect(lines()).toEqual(['starting again']);
  console.dispose();
  await settle();
  expect(failures).toEqual([]);
});

test('a ComfyUI that refuses the console its output is reported', async () => {
  const api = logApi();
  const refused = Object.assign(new Error('Request failed with status code 500'), {
    isAxiosError: true,
    response: { status: 500 },
  });
  api.getRawLogs = () => Promise.reject(refused);
  const { console, failures } = frameConsole(api);
  console.toggle();
  await settle();
  expect(failures).toEqual([refused]);
  console.dispose();
});

test('inside the SugarSubstitute frame the console docks under the card column and follows ComfyUI', async () => {
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  const host = document.createElement('div');
  document.body.append(host);
  const api = logApi();
  const execute = jest.fn();
  const console = new WorkspaceConsole({
    document,
    app: { api, extensionManager: { command: { execute } } },
    getHost: () => host,
    reserve: () => undefined,
    report: (error) => {
      throw error;
    },
  });
  console.setup();
  console.toggle();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(host.querySelector('.sc-console')).not.toBeNull();
  expect(host.style.getPropertyValue('--sc-console-inset')).toBe('200px');
  api.write('2026-01-01T00:00:01', 'live line');
  expect(host.querySelector('.sc-console__output')?.textContent).toContain('kept line');
  expect(host.querySelector('.sc-console__output')?.textContent).toContain('live line');
  expect(api.subscribed).toEqual([true]);
  expect(execute).not.toHaveBeenCalled();

  console.toggle();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(host.querySelector('.sc-console')).toBeNull();
  expect(host.style.getPropertyValue('--sc-console-inset')).toBe('');
  expect(api.subscribed).toEqual([true, false]);
  console.dispose();
});

test('outside the frame the console command opens ComfyUI’s own Logs panel', () => {
  const execute = jest.fn(async () => undefined);
  const host = document.createElement('div');
  const console = new WorkspaceConsole({
    document,
    app: { api: logApi(), extensionManager: { command: { execute } } },
    getHost: () => host,
    reserve: () => undefined,
    report: (error) => {
      throw error;
    },
  });
  console.toggle();
  expect(execute).toHaveBeenCalledWith(COMFY_LOGS_COMMAND);
  expect(host.querySelector('.sc-console')).toBeNull();
  console.dispose();
});

/** Press Ctrl+` on the page and report whether a later window listener, as ComfyUI's is, saw it. */
function pressConsoleKey(): boolean {
  let reachedComfy = false;
  const comfy = () => {
    reachedComfy = true;
  };
  window.addEventListener('keydown', comfy);
  document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key: '`', ctrlKey: true, bubbles: true, cancelable: true }),
  );
  window.removeEventListener('keydown', comfy);
  return reachedComfy;
}

test('without a native binding the frame leaves the former console shortcut alone', () => {
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  const execute = jest.fn();
  const console = new WorkspaceConsole({
    document,
    app: { extensionManager: { command: { execute } } },
    getHost: () => document.body,
    reserve: () => undefined,
    report: (error) => {
      throw error;
    },
  });
  console.setup();
  expect(pressConsoleKey()).toBe(true);
  expect(execute).not.toHaveBeenCalled();
  console.dispose();
});

/** A key combination as ComfyUI's keybinding store builds and compares them. */
class HostCombo {
  constructor(
    readonly key: string,
    readonly ctrl: boolean,
    readonly alt: boolean,
    readonly shift: boolean,
  ) {}
  static fromEvent(event: KeyboardEvent): HostCombo {
    return new HostCombo(event.key, event.ctrlKey || event.metaKey, event.altKey, event.shiftKey);
  }
  get isModifier(): boolean {
    return ['Control', 'Alt', 'Shift', 'Meta'].includes(this.key);
  }
  get isReservedByTextInput(): boolean {
    const held = [this.ctrl, this.alt, this.shift].filter(Boolean).length;
    return held === 0 || (this.shift && held === 1);
  }
  equals(other: unknown): boolean {
    return (
      other instanceof HostCombo &&
      other.key.toUpperCase() === this.key.toUpperCase() &&
      other.ctrl === this.ctrl &&
      other.alt === this.alt &&
      other.shift === this.shift
    );
  }
}

test('typing in a text field inside the frame never reads ComfyUI’s keybinding store', () => {
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  let reads = 0;
  const keybinding = {
    getKeybindingByCommandId: (command: string) => {
      reads += 1;
      return command === COMFY_LOGS_COMMAND
        ? { combo: new HostCombo('`', true, false, false) }
        : null;
    },
  };
  const mount = document.createElement('div');
  mount.id = 'vue-app';
  Reflect.set(mount, '__vue_app__', {
    config: { globalProperties: { $pinia: { _s: new Map([['keybinding', keybinding]]) } } },
  });
  const field = document.createElement('textarea');
  document.body.append(mount, field);
  const execute = jest.fn();
  const binding = new ComfyConsoleBinding(document, execute);
  binding.setup();
  const press = (init: KeyboardEventInit) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    field.dispatchEvent(event);
    return event.defaultPrevented;
  };
  for (const key of ['a', 'B', '`', 'Backspace', 'Enter']) expect(press({ key })).toBe(false);
  expect(press({ key: 'A', shiftKey: true })).toBe(false);
  expect(reads).toBe(0);
  expect(press({ key: '`', ctrlKey: true })).toBe(true);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(reads).toBeGreaterThan(0);
  binding.dispose();
});

test('outside the frame ComfyUI’s console key reaches ComfyUI untouched', () => {
  const host = document.createElement('div');
  const console = new WorkspaceConsole({
    document,
    app: { api: logApi(), extensionManager: { command: { execute: jest.fn() } } },
    getHost: () => host,
    reserve: () => undefined,
    report: (error) => {
      throw error;
    },
  });
  console.setup();
  expect(pressConsoleKey()).toBe(true);
  expect(host.querySelector('.sc-console')).toBeNull();
  console.dispose();
});

test('the console is a registered command in the View menu with no competing keybinding', () => {
  const toggle = jest.fn();
  const show = jest.fn();
  const registration = sugarCubesCommandRegistration({
    openCart: () => undefined,
    workspace: {
      startPage: { show },
      masonry: { toggle },
      canvas: { toggle },
      console: { toggle },
    },
    projects: [],
  });
  expect(registration.menuCommands).toContainEqual({
    path: ['File'],
    commands: ['SugarCubes.WorkflowStart'],
  });
  registration.commands.find((entry) => entry.id === 'SugarCubes.WorkflowStart')?.function();
  expect(show).toHaveBeenCalledTimes(1);
  const command = registration.commands.find((entry) => entry.id === 'SugarCubes.ToggleConsole');
  expect(command?.label).toBe('Toggle Console');
  command?.function();
  expect(toggle).toHaveBeenCalledTimes(1);
  expect(registration.menuCommands).toContainEqual({
    path: ['View'],
    commands: ['SugarCubes.ToggleConsole'],
  });
  // ComfyUI rejects a second default binding on a key it already binds, with an error toast.
  expect(registration).not.toHaveProperty('keybindings');
});

test('the console tools draw the vendored Fluent Copy and Broom icons, never hand-drawn paths', () => {
  const panel = new ConsolePanel(
    document,
    () => undefined,
    () => undefined,
  );
  const tools = [...panel.element.querySelectorAll<HTMLElement>('.sc-console__tool')];
  expect(
    tools.map((tool) =>
      tool.querySelector('[data-sc-fluent-icon]')?.getAttribute('data-sc-fluent-icon'),
    ),
  ).toEqual(['copy', 'broom']);
  expect(panel.element.querySelector('svg, path')).toBeNull();
  for (const tool of tools) {
    const icon = tool.querySelector<HTMLElement>('[data-sc-fluent-icon]');
    expect(icon?.style.getPropertyValue('mask')).toMatch(/icons\/action\/(copy|broom)\.svg/);
  }
});
