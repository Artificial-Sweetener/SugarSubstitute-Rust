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
/** Check how ComfyUI's page behaves when one of its parts does not arrive. */
import { test, expect } from '../support/LiveComfy.js';
import { loadWorkflow, setting } from '../support/NativeWorkflow.js';

/** The field of a note card, which ComfyUI's page fetches when the first such card is shown. */
const NOTE_FIELD = '**/assets/WidgetMarkdown-*.js';

test(
  'ComfyUI announces a card field that did not arrive, and the page never gets it',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await loadWorkflow(page);
    const heard = await page.evaluateHandle(async () => {
      const core = '/extensions/SugarCubes/comfyui/ui/core/';
      const {
        onComfyPartLost,
      }: typeof import('../../../frontend/comfyui/ui/core/ComfyPageParts.js') = await import(
        core + 'ComfyPageParts.js'
      );
      const seen = { times: 0 };
      onComfyPartLost(window, () => (seen.times += 1));
      return seen;
    });
    const refused: string[] = [];
    await page.route(NOTE_FIELD, (route) => {
      refused.push(route.request().url());
      return route.abort();
    });
    await page.evaluate(() => {
      const note = window.LiteGraph!.createNode('MarkdownNote');
      const { graph } = window.app as { graph: { add(node: unknown): void } };
      graph.add(note);
    });
    await expect
      .poll(() => heard.evaluate((seen) => seen.times), {
        message: 'S198: ComfyUI announces the part that did not arrive',
      })
      .toBeGreaterThan(0);
    await page.unroute(NOTE_FIELD);
    const again = await page.evaluate(
      (url) =>
        import(url).then(
          () => 'arrived',
          () => 'missing',
        ),
      refused[0] ?? '',
    );
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ announced: true, again }),
    });
    // The product's own browser is Chromium; another one may ask again.
    if (info.project.name === 'chromium') expect(again, 'S198: once per page').toBe('missing');
    await heard.dispose();
  },
);

test(
  'the font of SugarCubes’ icons is there before an icon is shown',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const faces = () =>
      page.evaluate(() =>
        [...document.fonts]
          .filter((face) => /^['"]?primeicons['"]?$/i.test(face.family))
          .map((face) => face.status),
      );
    await expect.poll(faces, { message: 'S199: ComfyUI ships the icon font' }).toEqual(['loaded']);
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ faces: await faces() }),
    });
  },
);
