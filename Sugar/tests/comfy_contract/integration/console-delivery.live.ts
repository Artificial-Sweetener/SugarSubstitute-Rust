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
/** Verify native retained and streamed logs reach the production Workspace Console. */
import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { command } from '../support/NativeWorkflow.js';

/** Have the server write its two witness lines and return them. */
async function writeSample(request: APIRequestContext): Promise<string[]> {
  const response = await request.post('/api/sugar-test-host/console-sample');
  await expect(response).toBeOK();
  const lines: unknown = await response.json();
  if (
    !Array.isArray(lines) ||
    lines.length !== 2 ||
    !lines.every((line): line is string => typeof line === 'string')
  )
    throw new Error('The installed server did not emit the two log witnesses.');
  return lines;
}

/** The lines of one sample the open console shows, in its order. */
async function shownLines(page: Page, sample: readonly string[]): Promise<string[]> {
  const lines = await page.locator('.sc-console__output .sc-console__line').allTextContents();
  return lines.filter((line) => sample.includes(line));
}

test(
  'the open Workspace Console displays retained and live native log lines once in order',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const sample = () => writeSample(request);
    const kept = await sample();
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    await command(page, 'SugarCubes.ToggleConsole');
    const panel = page.locator('.sc-console__output');
    await expect(panel).toBeVisible();
    const matching = (lines: string[]) => shownLines(page, lines);
    await expect
      .poll(() => matching(kept), {
        message: 'S11: the open console replays retained native messages in order',
      })
      .toEqual(kept);
    const live = await sample();
    await expect
      .poll(() => matching(live), {
        message: 'S11: app.api streams both native lines into the production console exactly once',
      })
      .toEqual(live);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        kept,
        replayed: await matching(kept),
        live,
        streamed: await matching(live),
      }),
    });
    await info.attach('measured-host-outcome', {
      contentType: 'application/json',
      body: JSON.stringify({
        retained: (await matching(kept)).length,
        streamed: (await matching(live)).length,
      }),
    });
    await command(page, 'SugarCubes.ToggleConsole');
    await expect(panel).toBeHidden();
    const keys = await page.evaluateHandle(() => {
      const store = Reflect.get(
        document.querySelector('#vue-app')!,
        '__vue_app__',
      ).config.globalProperties.$pinia._s.get('keybinding');
      const logs = store.getKeybindingByCommandId('Workspace.ToggleBottomPanelTab.logs-terminal');
      const toggle = 'SugarCubes.ToggleConsole';
      const editor = document.createElement('textarea');
      editor.addEventListener('keydown', (event) => event.stopPropagation());
      document.body.append(editor);
      return {
        focus: (edit: boolean) => (edit ? editor.focus() : editor.blur()),
        bind: (key: string) =>
          store.updateKeybindingOnCommand(
            new logs.constructor({ commandId: toggle, combo: { ctrl: true, alt: true, key } }),
          ),
        clear: () => {
          store.unsetKeybinding(store.getKeybindingByCommandId(toggle));
          store.unsetKeybinding(logs);
        },
        reset: () => store.resetKeybindingForCommand(logs.commandId),
        dispose: () => editor.remove(),
      };
    });

    for (const edit of [false, true]) {
      await keys.evaluate((x, focus) => x.focus(focus), edit);
      await page.keyboard.press('Control+Backquote');
      await expect(panel).toBeVisible();
      await keys.evaluate((x) => x.bind('k'));
      await page.keyboard.press('Control+Alt+k');
      await expect(panel).toBeHidden();
      await keys.evaluate((x) => x.bind('j'));
      await page.keyboard.press('Control+Alt+k');
      await expect(panel).toBeHidden();
      await page.keyboard.press('Control+Alt+j');
      await expect(panel).toBeVisible();
      await keys.evaluate((x) => x.clear());
      await page.keyboard.press('Control+Alt+j');
      await page.keyboard.press('Control+Backquote');
      await expect(panel).toBeVisible();
      await keys.evaluate((x) => x.reset());
      await page.keyboard.press('Control+Backquote');
      await expect(panel).toBeHidden();
    }
    await keys.evaluate((x) => x.dispose());
  },
);

test(
  'the open Workspace Console goes on after the page lost its connection',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    await command(page, 'SugarCubes.ToggleConsole');
    await expect(page.locator('.sc-console__output')).toBeVisible();
    const before = await writeSample(request);
    await expect.poll(() => shownLines(page, before)).toEqual(before);

    const connection = await page.evaluateHandle(async () => {
      const { api } = await import('/scripts/api.js');
      const events: string[] = [];
      const client: EventTarget & { readonly socket: WebSocket } = Object(api);
      for (const name of ['reconnecting', 'reconnected'])
        client.addEventListener(name, () => events.push(name));
      client.socket.close();
      return { events };
    });
    await expect.poll(() => connection.evaluate(({ events }) => events[0])).toBe('reconnecting');
    const missed = await writeSample(request);
    await expect
      .poll(() => connection.evaluate(({ events }) => events), {
        message: 'S195: ComfyUI announces the connection it lost and the one it made again',
      })
      .toEqual(['reconnecting', 'reconnected']);
    await expect
      .poll(() => shownLines(page, missed), {
        message: 'S195: the open console shows once what ComfyUI wrote while nobody listened',
      })
      .toEqual(missed);
    const live = await writeSample(request);
    await expect
      .poll(() => shownLines(page, live), {
        message: 'S195: ComfyUI streams its output again to the page that came back',
      })
      .toEqual(live);
    expect(await shownLines(page, before), 'S195: nothing is repeated').toEqual(before);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        missed: (await shownLines(page, missed)).length,
        streamed: (await shownLines(page, live)).length,
      }),
    });
    await connection.dispose();
  },
);
