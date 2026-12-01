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
import { expect, expectSugarLoaded, test } from '../support/LiveComfy.js';

for (const transport of ['native', 'uxp'] as const) {
  test(`${transport} editor panel negotiates Plugin Mode and reserved geometry through real extension setup`, async ({
    page,
  }) => {
    const host = 'fixture.editor.panel';
    const session = 'compatibility-editor-session';
    await page.addInitScript(
      ({ host, session, transport }) => {
        let deliver: ((message: unknown) => void) | undefined;
        const send = (message: { type?: string }): void => {
          if (message.type === 'applied')
            document.documentElement.dataset.compatibilityReceipt = 'applied';
          if (message.type !== 'ready') return;
          queueMicrotask(() => {
            deliver?.({
              protocol: 'sugarcubes.host',
              version: 1,
              session,
              type: 'description',
              protocols: [{ name: 'sugarcubes.panel', version: 3 }],
              capabilities: [{ name: 'presentation.host-styles' }],
            });
            deliver?.({
              protocol: 'sugarcubes.panel',
              version: 3,
              session,
              type: 'configure',
              presentation: {
                pluginMode: true,
                visualStyle: 'photopro',
                photoProPalette: 'dark-gray',
                accentColor: '#d6d6d6',
                resizeCornerSize: 18,
              },
            });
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
      { host, session, transport },
    );
    const query = new URLSearchParams({ 'sc-panel-host': host, 'sc-panel-session': session });
    if (transport === 'native') query.set('sc-panel-transport', 'native');
    await page.goto('/?' + query.toString(), { waitUntil: 'domcontentloaded' });
    const root = page.locator('html');
    await expectSugarLoaded(page);
    await expect(root).toHaveAttribute('data-compatibility-receipt', 'applied');
    await expect(root).toHaveAttribute('data-sc-plugin-mode', '');
    await expect(root).toHaveAttribute('data-sc-visual-style', 'photopro');
    await expect(root).toHaveCSS('--sc-panel-resize-corner', '18px');
  });
}

test('the embedded Comfy page switches between its declared system accent and the saved custom color', async ({
  page,
  request,
}, info) => {
  const key = 'SugarCubes.Appearance.AccentColor',
    source = 'SugarCubes.Appearance.AccentSource';
  const expected = { system: '#a84a69', custom: '#216dab' };
  const darkIndicator = { custom: '#52b1ff', system: '#ff87af' };
  const prev = await (await request.get('/settings')).json();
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
        .poll(color, { timeout: 1500 })
        .toBe(darkIndicator[chosen])
        .catch(() => {});
      const stored = async () => (await request.get('/settings')).json();
      await expect
        .poll(
          async () => {
            const profile = await stored();
            return [profile[key], profile[source]];
          },
          { timeout: 4000 },
        )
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
    await request.post('/settings', {
      data: { [key]: prev[key] ?? '#479ef5', [source]: prev[source] ?? 'system' },
    });
  }
});
