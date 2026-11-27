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
/** Prove the page tells a host the chosen canvas device and offers the devices the host lists. */
import { expect, test } from '@jest/globals';
import {
  HostCanvasRendererLink,
  type CanvasRendererState,
} from '../../../frontend/comfyui/ui/core/canvas_renderer/HostCanvasRendererLink.js';
import { CanvasRendererSettings } from '../../../frontend/comfyui/ui/settings/CanvasRendererSettings.js';
import { settingsCatalogFor } from '../../../frontend/comfyui/ui/settings/workspace/SettingsCatalog.js';
import type { SettingsControl } from '../../../frontend/comfyui/ui/settings/workspace/SettingsModel.js';
import { isCanvasRendererClientMessage } from '../../../integrations/shared/CanvasRendererValidation.generated.js';

const session = 'session-0123456789abcdef';
const envelope = { protocol: 'sugarcubes.canvas-renderer', version: 1, session };
const software = { value: 'cpu', name: '' };
const card = { value: 'vulkan:10de:2b85', name: 'NVIDIA GeForce RTX 5090' };
const ROW = 'generation.output_canvas.renderer';

/** A scripted host channel. */
function channel() {
  const sent: unknown[] = [];
  let receive: (value: unknown) => void = () => undefined;
  return {
    sent,
    host: (value: unknown) => receive(value),
    transport: {
      session,
      send: (value: unknown) => void sent.push(value),
      subscribe: (listener: (value: unknown) => void) => {
        receive = listener;
        return () => {
          receive = () => undefined;
        };
      },
    },
  };
}

/** A ComfyUI whose settings keep values and run change handlers as the real one does. */
function comfy(stored?: unknown) {
  const values = new Map<string, unknown>();
  const definitions = new Map<string, { onChange?(value: unknown): void }>();
  const events = new EventTarget();
  const setting = {
    settings: {} as Record<string, unknown>,
    get: (id: string) => values.get(id),
    set: (id: string, value: unknown) => {
      values.set(id, value);
      definitions.get(id)?.onChange?.(value);
      events.dispatchEvent(new Event(`${id}.change`));
    },
  };
  const app = {
    ui: {
      settings: Object.assign(events, {
        addSetting: (definition: {
          id: string;
          defaultValue: unknown;
          onChange?(value: unknown): void;
        }) => {
          definitions.set(definition.id, definition);
          if (!values.has(definition.id))
            values.set(definition.id, stored ?? definition.defaultValue);
          // ComfyUI reports the stored value as a setting registers.
          definition.onChange?.(values.get(definition.id));
        },
      }),
    },
    extensionManager: { setting },
  };
  return { app, values, set: setting.set };
}

/** The row's one control, as the settings workspace draws it. */
function control(app: unknown): Extract<SettingsControl, { kind: 'choice' }> {
  const row = settingsCatalogFor(app).row(ROW);
  const found = row?.controls?.[0];
  if (found?.kind !== 'choice') throw new Error('The canvas device row has no choice control.');
  return found;
}

test('the link states the stored choice before it watches, then each change, and shows the host’s state', () => {
  const host = channel();
  const shown: CanvasRendererState[] = [];
  let change: (value: string) => void = () => undefined;
  let disposed = 0;
  const link = new HostCanvasRendererLink(
    host.transport,
    {
      read: () => card.value,
      subscribe: (listener) => {
        change = listener;
        return () => {
          change = () => undefined;
        };
      },
      present: (state) => void shown.push(state),
      dispose: () => void (disposed += 1),
    },
    (error) => {
      throw error;
    },
  );
  link.start();
  link.start();
  // The preference first: the host must have it before the canvas is used.
  expect(host.sent).toEqual([
    { ...envelope, type: 'preference', value: card.value },
    { ...envelope, type: 'watch' },
  ]);
  for (const message of host.sent) expect(isCanvasRendererClientMessage(message)).toBe(true);

  const state = {
    ...envelope,
    type: 'state',
    active: 'cpu',
    fallback: '',
    choices: [software, card],
  };
  host.host({ ...state, revision: 2 });
  expect(shown).toEqual([{ active: 'cpu', fallback: '', choices: [software, card] }]);
  // A repeated or older state, another session's and a malformed one change nothing.
  host.host({ ...state, revision: 2, active: card.value });
  host.host({ ...state, revision: 9, session: 'session-ffffffffffffffff' });
  host.host({ ...state, revision: 9, choices: 'all' });
  expect(shown).toHaveLength(1);
  host.host({ ...state, revision: 3, active: card.value });
  expect(shown.at(-1)?.active).toBe(card.value);

  change('cpu');
  expect(host.sent.at(-1)).toEqual({ ...envelope, type: 'preference', value: 'cpu' });
  link.dispose();
  change('default');
  host.host({ ...state, revision: 4 });
  expect([host.sent.length, shown.length, disposed]).toEqual([3, 2, 1]);
});

test('the settings row appears once the host says what it offers and stores the chosen device', async () => {
  const { app, values, set } = comfy();
  const settings = new CanvasRendererSettings(app);
  const changes: string[] = [];
  settings.subscribe((value) => changes.push(value));
  // Registration reports the stored value; that is not a change.
  expect([settings.read(), changes]).toEqual(['default', []]);
  const row = settingsCatalogFor(app).row(ROW);
  expect(row?.visible?.read()).toBe(false);

  settings.present({ active: 'cpu', fallback: '', choices: [software, card] });
  expect(row?.visible?.read()).toBe(true);
  const choice = control(app);
  expect(choice.choices.read()).toEqual([
    { value: 'cpu', label: 'Software' },
    { value: card.value, label: card.name },
  ]);
  // With no choice made the list shows the device the host is drawing with.
  expect(choice.value.read()).toBe('cpu');

  await choice.value.write(card.value);
  expect(values.get('SugarCubes.Canvas.Renderer')).toBe(card.value);
  expect([settings.read(), choice.value.read(), changes]).toEqual([
    card.value,
    card.value,
    [card.value],
  ]);
  // The same value again, as ComfyUI can report it, is not a second change.
  set('SugarCubes.Canvas.Renderer', card.value);
  expect(changes).toEqual([card.value]);

  settings.dispose();
  expect(settingsCatalogFor(app).row(ROW)).toBeNull();
});

test('a chosen device the host cannot use stays selected and says so', () => {
  const { app } = comfy('vulkan:1002:73bf');
  const settings = new CanvasRendererSettings(app);
  expect(settings.read()).toBe('vulkan:1002:73bf');
  // Not listed at all: kept as its own entry rather than silently replaced.
  settings.present({ active: 'cpu', fallback: 'adapter_unavailable', choices: [software, card] });
  const choice = control(app);
  expect(choice.value.read()).toBe('vulkan:1002:73bf');
  expect(choice.choices.read().at(-1)).toEqual({
    value: 'vulkan:1002:73bf',
    label: 'vulkan:1002:73bf (not available)',
  });
  // Listed, but the host fell back to software for it.
  settings.present({
    active: 'cpu',
    fallback: 'composition_adapter_mismatch',
    choices: [software, { value: 'vulkan:1002:73bf', name: 'Radeon RX 6800' }],
  });
  expect(choice.choices.read()).toEqual([
    { value: 'cpu', label: 'Software' },
    { value: 'vulkan:1002:73bf', label: 'Radeon RX 6800 (not available, using Software)' },
  ]);
  // A stored value that is not bounded text reads as no choice.
  expect(new CanvasRendererSettings(comfy('x'.repeat(65)).app).read()).toBe('default');
});

test('what uses the canvas waits until the host has answered, and never for a link that ended', () => {
  const preferences = {
    read: () => 'cpu',
    subscribe: () => () => undefined,
    present: () => undefined,
    dispose: () => undefined,
  };
  const fail = (error: unknown): never => {
    throw error;
  };
  const host = channel();
  const link = new HostCanvasRendererLink(host.transport, preferences, fail);
  link.start();
  const ran: string[] = [];
  link.afterStated(() => ran.push('first'));
  // The preference is on its way; only the host's state proves it arrived.
  expect(ran).toEqual([]);
  host.host({ ...envelope, type: 'state', revision: 1, active: 'cpu', fallback: '', choices: [] });
  expect(ran).toEqual(['first']);
  link.afterStated(() => ran.push('later'));
  expect(ran).toEqual(['first', 'later']);

  // A link that ends before any answer keeps nothing waiting.
  const silent = channel();
  const ended = new HostCanvasRendererLink(silent.transport, preferences, fail);
  ended.start();
  ended.afterStated(() => ran.push('released'));
  ended.dispose();
  expect(ran.at(-1)).toBe('released');

  // Nor does one whose transport refuses the preference.
  const reported: unknown[] = [];
  const broken = new HostCanvasRendererLink(
    {
      session,
      send: () => {
        throw new Error('closed');
      },
      subscribe: () => () => undefined,
    },
    preferences,
    (error) => void reported.push(error),
  );
  broken.start();
  broken.afterStated(() => ran.push('unsent'));
  expect([ran.at(-1), reported.length]).toEqual(['unsent', 1]);
});
