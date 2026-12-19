/** @jest-environment node */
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
/**
 * Prove that a prompt takes typing before the bundled tag list is ready and suggests once it is.
 * @jest-environment node
 */
import {
  expectSource,
  startPromptBrowser,
  type PromptBrowserFixture,
} from '../support/PromptBrowserServer.js';

let fixture: PromptBrowserFixture;

beforeAll(async () => {
  fixture = await startPromptBrowser();
});

afterAll(async () => {
  await fixture.close();
});

test.each(['nodes-1', 'nodes-2'] as const)(
  '%s takes typing while the tag list is prepared and suggests once the next keystroke lands after it arrives',
  async (renderer) => {
    const page = await fixture.browser.newPage();
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route('**/PromptTagCatalogWorker.js', async (route) => {
      await held;
      await route.continue();
    });
    try {
      await page.goto(fixture.address);
      await page.waitForFunction(() => !!window.promptBrowserProof);
      await page.evaluate((renderer) => window.promptBrowserProof.mount(renderer, 1, ''), renderer);
      await page.locator('[data-sc-prompt-editor] .cm-content').waitFor({ state: 'visible' });
      await page.locator('.cm-content').focus();
      await page.keyboard.type('blue_e');
      await expectSource(page, 'blue_e');
      expect(await page.getByRole('option').count()).toBe(0);

      // The prepared list waits while the person is in the prompt, so nothing they began is retired.
      release();
      await page.waitForFunction(() => window.promptBrowserProof.tagCatalogReady());
      expect(await page.getByRole('option').count()).toBe(0);
      await page.keyboard.type('y');
      await page
        .getByRole('option', { name: /^blue eyes,/ })
        .first()
        .waitFor();
      await page.keyboard.press('Tab');
      await expectSource(page, 'blue eyes, ');
      expect(await page.evaluate(() => window.promptBrowserProof.read().errors)).toEqual([]);
    } finally {
      release();
      await page.close();
    }
  },
);
