/** @jest-environment node */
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
 * Prove typing that began in a native textarea continues in the editor that replaces it.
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
  '%s continues typing at the native caret once the editor replaces the focused textarea',
  async (renderer) => {
    const page = await fixture.browser.newPage();
    try {
      await page.goto(fixture.address);
      await page.waitForFunction(() => !!window.promptBrowserProof);
      // Mounting and focusing run in one task, so the person is typing before the editor exists.
      const typing = await page.evaluate((renderer) => {
        window.promptBrowserProof.mount(renderer, 1, 'carried over');
        const native = document.querySelector<HTMLTextAreaElement>('main textarea');
        native?.focus();
        native?.setSelectionRange(0, 0);
        return {
          focused: !!native && document.activeElement === native,
          editor: !!document.querySelector('[data-sc-prompt-editor] .cm-content'),
        };
      }, renderer);
      expect(typing).toEqual({ focused: true, editor: false });
      await page.locator('[data-sc-prompt-editor] .cm-content').waitFor({ state: 'visible' });
      await page.keyboard.type('well ');
      await expectSource(page, 'well carried over');
      const after = await page.evaluate(() => ({
        inEditor: !!document.activeElement?.closest('[data-sc-prompt-editor]'),
        errors: window.promptBrowserProof.read().errors,
      }));
      expect(after).toEqual({ inEditor: true, errors: [] });
    } finally {
      await page.close();
    }
  },
);
