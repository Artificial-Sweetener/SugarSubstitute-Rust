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
/** Exercise both external editor messaging boundaries against a real ComfyUI page. */
import { expectSugarLoaded } from '../support/BrowserStartup.js';
import { expect, test } from '../support/LiveComfy.js';

import type { Page } from '@playwright/test';
import { HOST_PROFILE_SLOTS } from '../../../integrations/shared/conformance/HostProfiles.js';
import { isPanelConfigure } from '../../../integrations/shared/PanelValidation.generated.js';
import { isHostDescriptionMessage } from '../../../integrations/shared/HostValidation.generated.js';
import { recordedProfiles } from '../../editor_integrations/support/RecordedProfiles.js';
import { setting } from '../support/NativeWorkflow.js';

async function openEditorPanel(
  page: Page,
  host: string,
  session: string,
  transport: 'native' | 'uxp',
  replies: unknown[],
  route?: string,
): Promise<void> {
  await page.addInitScript(
    ({ host, session, transport, replies }) => {
      let deliver: ((message: unknown) => void) | undefined;
      const send = (message: { protocol?: string; type?: string; session?: string }): void => {
        if (message.protocol !== 'sugarcubes.panel') return;
        const state = document.documentElement.dataset;
        if (message.type === 'applied') state.compatibilityReceipt = JSON.stringify(message);
        if (message.type !== 'ready') return;
        state.compatibilityReady = JSON.stringify(message);
        if (message.session !== session) return;
        queueMicrotask(() => {
          for (const reply of replies) deliver?.(reply);
        });
      };
      if (transport === 'native') {
        Reflect.set(window, 'sugarcubesPanelHost', {
          host,
          session,
          send,
          subscribe: (receive: (message: unknown) => void) => {
            deliver = receive;
            return () => {
              deliver = undefined;
            };
          },
        });
      } else {
        const bridge = { postMessage: send };
        Reflect.set(window, 'uxpHost', bridge);
        deliver = (data) => {
          const event = new MessageEvent('message', { origin: host, data });
          Object.defineProperty(event, 'source', { value: bridge });
          window.dispatchEvent(event);
        };
      }
    },
    { host, session, transport, replies },
  );
  const query = new URLSearchParams({ 'sc-panel-host': host, 'sc-panel-session': session });
  if (transport === 'native') query.set('sc-panel-transport', 'native');
  await page.goto(route ?? '/?' + query.toString(), { waitUntil: 'domcontentloaded' });
}

const editorHost = 'fixture.editor.panel';
const editorSession = 'compatibility-editor-session';
const panelConfiguration = {
  protocol: 'sugarcubes.panel',
  version: 3,
  session: editorSession,
  type: 'configure',
  presentation: {
    pluginMode: true,
    visualStyle: 'photopro',
    photoProPalette: 'dark-gray',
    accentColor: '#d6d6d6',
    resizeCornerSize: 18,
  },
};
const panelReplies = [
  {
    protocol: 'sugarcubes.host',
    version: 1,
    session: editorSession,
    type: 'description',
    protocols: [{ name: 'sugarcubes.panel', version: 3 }],
    capabilities: [{ name: 'presentation.host-styles' }],
  },
  panelConfiguration,
];

for (const transport of ['native', 'uxp'] as const) {
  test(
    `${transport} editor panel negotiates Plugin Mode and reserved geometry through real extension setup`,
    { tag: '@browser' },
    async ({ page }) => {
      await openEditorPanel(page, editorHost, editorSession, transport, panelReplies);
      const root = page.locator('html');
      await expectSugarLoaded(page);
      await expect(root).toHaveAttribute('data-compatibility-receipt', /"type":"applied"/);
      await expect(root).toHaveAttribute('data-sc-plugin-mode', '');
      await expect(root).toHaveAttribute('data-sc-visual-style', 'photopro');
      await expect(root).toHaveCSS('--sc-panel-resize-corner', '18px');
    },
  );
}

test(
  'native editor identity survives an erased route and rejects partial or ambiguous navigation',
  { tag: '@browser' },
  async ({ page }, info) => {
    const root = page.locator('html');
    await openEditorPanel(
      page,
      editorHost,
      editorSession,
      'native',
      panelReplies,
      '/?workflow=restored#workflow',
    );
    await expectSugarLoaded(page);
    await expect(root).toHaveAttribute('data-compatibility-receipt', /"type":"applied"/);
    await expect(root).toHaveCSS('--sc-panel-resize-corner', '18px');
    const results: Record<string, unknown> = {
      restored: await root.evaluate((element) => ({
        applied: element.getAttribute('data-compatibility-receipt'),
        plugin: element.hasAttribute('data-sc-plugin-mode'),
        clearance: (element as HTMLElement).style.getPropertyValue('--sc-panel-resize-corner'),
      })),
    };
    for (const [name, query] of [
      ['partial', 'sc-panel-transport=native'],
      [
        'duplicate',
        `sc-panel-host=${editorHost}&sc-panel-session=${editorSession}&sc-panel-transport=native&sc-panel-transport=native`,
      ],
      [
        'different-session',
        `sc-panel-host=${editorHost}&sc-panel-session=previous-editor-session&sc-panel-transport=native`,
      ],
    ] as const) {
      await page.goto('/?' + query, { waitUntil: 'domcontentloaded' });
      await expectSugarLoaded(page);
      const state = await root.evaluate((element) => ({
        ready: element.getAttribute('data-compatibility-ready'),
        applied: element.getAttribute('data-compatibility-receipt'),
        plugin: element.hasAttribute('data-sc-plugin-mode'),
      }));
      results[name] = state;
      expect.soft(state, name).toEqual({ ready: null, applied: null, plugin: false });
    }
    await info.attach('measured-host-state', {
      body: JSON.stringify(results),
      contentType: 'application/json',
    });
  },
);

test(
  'replacing the UXP bridge accepts only the current editor source and origin',
  { tag: '@browser' },
  async ({ page }, info) => {
    await openEditorPanel(page, editorHost, editorSession, 'uxp', panelReplies);
    await expectSugarLoaded(page);
    const root = page.locator('html');
    await expect(root).toHaveCSS('--sc-panel-resize-corner', '18px');
    const observed = await page.evaluate(
      ({ host, configuration }) => {
        const stale: unknown = Reflect.get(window, 'uxpHost');
        const acknowledgments: string[] = [];
        const current = {
          postMessage(message: { type: string }): void {
            if (message.type === 'applied')
              acknowledgments.push(this === current ? 'current' : 'unbound');
          },
        };
        Reflect.set(window, 'uxpHost', current);
        const deliver = (source: unknown, origin: string, clearance: number) => {
          const data = {
            ...configuration,
            presentation: { ...configuration.presentation, resizeCornerSize: clearance },
          };
          const event = new MessageEvent('message', { origin, data });
          Object.defineProperty(event, 'source', { value: source });
          window.dispatchEvent(event);
          return {
            clearance: document.documentElement.style.getPropertyValue('--sc-panel-resize-corner'),
            acknowledgments: [...acknowledgments],
          };
        };
        return {
          stale: deliver(stale, host, 21),
          wrongOrigin: deliver(current, 'other.editor', 22),
          replacement: deliver(current, host, 23),
        };
      },
      { host: editorHost, configuration: panelConfiguration },
    );
    await info.attach('measured-host-state', {
      body: JSON.stringify(observed),
      contentType: 'application/json',
    });
    expect(observed).toEqual({
      stale: { clearance: '18px', acknowledgments: [] },
      wrongOrigin: { clearance: '18px', acknowledgments: [] },
      replacement: { clearance: '23px', acknowledgments: ['current'] },
    });
    await expect(root).toHaveCSS('--sc-panel-resize-corner', '23px');
  },
);

for (const slot of HOST_PROFILE_SLOTS) {
  for (const profile of recordedProfiles(slot)) {
    test(
      `${slot} ${profile.release} recorded editor presentation survives Comfy startup`,
      { tag: '@browser' },
      async ({ loaded: page }, info) => {
        // Use an explicit saved user style so hosts without presentation ownership exercise precedence.
        await setting(page, 'SugarCubes.Appearance.PluginMode', false);
        await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
        const root = page.locator('html');
        await expect(root).toHaveAttribute('data-sc-visual-style', 'fluent');
        const replies = profile.transcript
          .filter((row) => row.from === 'host')
          .map((row) => row.message);
        const configure = replies.find(isPanelConfigure);
        const description = replies.find(isHostDescriptionMessage);
        const ownsStyle = description?.capabilities.some(
          ({ name }) => name === 'presentation.host-styles',
        );
        if (profile.channel === 'panel') {
          if (!profile.session || !configure || !description)
            throw new Error(`Missing presentation handshake in ${slot} ${profile.release}`);
          await openEditorPanel(
            page,
            'fixture.editor.panel',
            profile.session,
            slot === 'photoshop' ? 'uxp' : 'native',
            replies.filter((message) => message === configure || message === description),
          );
        } else {
          await page.reload({ waitUntil: 'domcontentloaded' });
        }
        await expectSugarLoaded(page);
        const expectedStyle = ownsStyle ? configure?.presentation.visualStyle : 'fluent';
        if (!expectedStyle) throw new Error('The recorded editor has no expected appearance.');
        await expect.soft(root).toHaveAttribute('data-sc-visual-style', expectedStyle);
        if (profile.channel === 'panel')
          await expect.soft(root).toHaveAttribute('data-compatibility-receipt', /"type":"applied"/);
        const state = await root.evaluate((element) => {
          const read = (key: string): unknown => JSON.parse(element.getAttribute(key) ?? 'null');
          return {
            ready: read('data-compatibility-ready'),
            applied: read('data-compatibility-receipt'),
            style: element.getAttribute('data-sc-visual-style'),
            palette: element.getAttribute('data-sc-photopro-palette'),
            plugin: element.hasAttribute('data-sc-plugin-mode'),
            clearance: (element as HTMLElement).style.getPropertyValue('--sc-panel-resize-corner'),
          };
        });
        await info.attach('measured-host-state', {
          body: JSON.stringify({ host: slot, release: profile.release, ...state }),
          contentType: 'application/json',
        });
        expect.soft(state.plugin).toBe(ownsStyle ? configure?.presentation.pluginMode : false);
        if (configure?.presentation.photoProPalette && ownsStyle)
          expect.soft(state.palette).toBe(configure.presentation.photoProPalette);
        if (configure)
          expect.soft(state.clearance).toBe(String(configure.presentation.resizeCornerSize) + 'px');
        for (const type of ['ready', 'applied'] as const) {
          const recorded = profile.transcript.find(
            (row) =>
              row.from === 'page' &&
              typeof row.message === 'object' &&
              row.message !== null &&
              'type' in row.message &&
              row.message.type === type,
          );
          if (profile.channel === 'panel') expect(recorded).toBeDefined();
          expect.soft(state[type]).toEqual(recorded?.message ?? null);
        }
      },
    );
  }
}

test(
  'the embedded Comfy page switches between its declared system accent and the saved custom color',
  { tag: '@browser' },
  async ({ page, request }, info) => {
    const key = 'SugarCubes.Appearance.AccentColor',
      source = 'SugarCubes.Appearance.AccentSource';
    const expected = { system: '#a84a69', custom: '#216dab' };
    const darkIndicator = { custom: '#52b1ff', system: '#ff87af' };
    const prev = await (await request.get('/api/settings')).json();
    try {
      await openEditorPanel(page, editorHost, editorSession, 'native', [
        {
          protocol: 'sugarcubes.host',
          version: 1,
          session: editorSession,
          type: 'description',
          protocols: [{ name: 'sugarcubes.panel', version: 3 }],
          capabilities: [{ name: 'presentation.system-accent' }],
        },
        {
          ...panelConfiguration,
          presentation: { ...panelConfiguration.presentation, accentColor: expected.system },
        },
      ]);
      await expectSugarLoaded(page);
      await expect(page.locator('html')).toHaveAttribute(
        'data-compatibility-receipt',
        /"type":"applied"/,
      );
      if (await page.locator('meta[name=sugar-compatibility-fault]').count())
        await page.evaluate(() => window.dispatchEvent(new Event('sugar-compatibility-arm')));
      await setting(page, key, expected.custom);
      const rows = [];
      for (const chosen of ['custom', 'system', 'custom'] as const) {
        await setting(page, source, chosen);
        const color = () =>
          page.evaluate(() =>
            getComputedStyle(document.documentElement)
              .getPropertyValue('--sc-accent-color')
              .trim()
              .toLowerCase(),
          );
        await expect
          .poll(color)
          .toBe(darkIndicator[chosen])
          .catch(() => {});
        const stored = async () => (await request.get('/api/settings')).json();
        await expect
          .poll(async () => {
            const profile = await stored();
            return [profile[key], profile[source]];
          })
          .toEqual([expected.custom, chosen])
          .catch(() => {});
        const preferences = await stored();
        rows.push({
          source: chosen,
          displayed: await color(),
          custom: preferences[key],
          savedSource: preferences[source],
        });
      }
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({ configured: expected, darkIndicator, rows }),
      });
      await info.attach('measured-host-outcome', {
        contentType: 'application/json',
        body: JSON.stringify(rows),
      });
      expect(
        rows,
        'Both source changes repaint the installed page, and its saved custom color survives the system accent',
      ).toEqual(
        ['custom', 'system', 'custom'].map((source) => ({
          source,
          savedSource: source,
          displayed: darkIndicator[source as keyof typeof darkIndicator],
          custom: expected.custom,
        })),
      );
    } finally {
      await request.post('/api/settings', {
        data: { [key]: prev[key] ?? '#479ef5', [source]: prev[source] ?? 'system' },
      });
    }
  },
);
