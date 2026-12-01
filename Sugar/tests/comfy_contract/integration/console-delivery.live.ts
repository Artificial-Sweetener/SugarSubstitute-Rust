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
import { expect, test } from '../support/LiveComfy.js';
import { command } from '../support/NativeWorkflow.js';

test('the open Workspace Console displays retained and live native log lines once in order', async ({
  loaded: page,
  request,
}, info) => {
  const sample = async () => {
    const response = await request.post('/sugar-test-host/console-sample');
    await expect(response).toBeOK();
    const lines: unknown = await response.json();
    if (
      !Array.isArray(lines) ||
      lines.length !== 2 ||
      !lines.every((line): line is string => typeof line === 'string')
    )
      throw new Error('The installed server did not emit the two log witnesses.');
    return lines;
  };
  const kept = await sample();
  await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
  await command(page, 'SugarCubes.ToggleConsole');
  const panel = page.locator('.sc-console__output');
  await expect(panel).toBeVisible();
  const matching = async (lines: string[]) =>
    (await panel.locator('.sc-console__line').allTextContents()).filter((line) =>
      lines.includes(line),
    );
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
});
