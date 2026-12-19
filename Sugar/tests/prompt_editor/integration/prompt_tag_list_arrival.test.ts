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
 * Prove that a prompt box keeps its typing while the bundled tag list is prepared, and that the
 * editor replacing it arrives with tag completion.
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
  '%s keeps the native box while the tag list is prepared, then continues in an editor that completes tags',
  async (renderer) => {
    const page = await fixture.browser.newPage();
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let requested = (): void => undefined;
    const preparing = new Promise<void>((resolve) => {
      requested = resolve;
    });
    await page.route('**/PromptTagCatalogWorker.js', async (route) => {
      requested();
      await held;
      await route.continue();
    });
    try {
      await page.goto(fixture.address);
      await page.waitForFunction(() => !!window.promptBrowserProof);
      await page.evaluate((renderer) => {
        window.promptBrowserProof.mount(renderer, 1, 'blue_e');
        const native = document.querySelector<HTMLTextAreaElement>('main textarea');
        native?.focus();
        native?.setSelectionRange(6, 6);
      }, renderer);
      await preparing;
      const waiting = await page.evaluate(() => ({
        editor: !!document.querySelector('[data-sc-prompt-editor]'),
        native: document.activeElement?.tagName,
      }));
      expect(waiting).toEqual({ editor: false, native: 'TEXTAREA' });

      release();
      await page.locator('[data-sc-prompt-editor] .cm-content').waitFor({ state: 'visible' });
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
