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
 * Prove keyboard paste through the real clipboard, including a clipboard that changes mid-read.
 * @jest-environment node
 */
import type { Page } from '@playwright/test';
import {
  expectSource,
  mountPrompt,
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

/** Mount a focused prompt with its caret at the end and system clipboard access granted. */
async function pastePrompt(renderer: 'nodes-1' | 'nodes-2', source: string): Promise<Page> {
  const page = await mountPrompt(fixture, renderer, source);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.locator('.cm-content').focus();
  await page.keyboard.press('Control+End');
  return page;
}

/** Place text on the system clipboard and return the exact text a paste will receive. */
async function copyToClipboard(page: Page, text: string): Promise<string> {
  const copied = await page.evaluate(async (value) => {
    await navigator.clipboard.writeText(value);
    return navigator.clipboard.readText();
  }, text);
  // The platform clipboard owns newline spelling (Windows stores CRLF); the prompt keeps it exactly.
  expect(copied.replace(/\r\n/gu, '\n')).toBe(text);
  return copied;
}

test.each(['nodes-1', 'nodes-2'] as const)(
  '%s repeatedly replaces a dragged selection in a second prompt and undoes the exact paste',
  async (renderer) => {
    const source =
      'oil painting, (green leaves:1.2), 雪\n' +
      Array.from(
        { length: 26 },
        (_, i) => `\n**Scene ${i + 1}\nmountains, (soft light:1.1), river, blue flowers\n`,
      ).join('');
    const target = 'watercolor, (blue sky:1.20), reflections';
    const page = await pastePrompt(renderer, target);
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    try {
      await page.evaluate((text) => window.promptBrowserProof.mountCopySource(text), source);
      const origin = page.locator('[data-copy-source] .cm-content');
      const content = page.locator('main .cm-content');
      for (let pass = 0; pass < 6; pass++) {
        await origin.focus();
        await page.keyboard.press('Control+a');
        await page.keyboard.press('Control+c');
        const line = await content.locator('.cm-line').first().boundingBox();
        if (!line) throw new Error('Missing destination line');
        const y = line.y + line.height / 2;
        const edges = [line.x + 1, line.x + line.width - 2];
        if (pass % 2) edges.reverse();
        await page.mouse.move(edges[0]!, y);
        await page.mouse.down();
        await page.mouse.move(edges[1]!, y, { steps: 8 });
        await page.mouse.up();
        await page.keyboard.press('Control+v');
        await expectSource(page, source);
        await page.keyboard.press('Control+z');
        await expectSource(page, target);
        expect(await page.evaluate(() => window.promptBrowserProof.copySourceText())).toBe(source);
        await page.keyboard.press('ArrowRight');
      }
      expect(await page.evaluate(() => window.promptBrowserProof.read().errors)).toEqual([]);
      expect(failures).toEqual([]);
    } finally {
      await page.close();
    }
  },
);

test.each(['nodes-1', 'nodes-2'] as const)(
  '%s pastes plain, multiline and Unicode text at the caret with one undo step each',
  async (renderer) => {
    const page = await pastePrompt(renderer, 'a cat');
    try {
      const pasted: string[] = [];
      for (const text of [', blue eyes', ',\nline two,\nline three', ', 猫 👨‍👩‍👧 émoji']) {
        pasted.push(await copyToClipboard(page, text));
        await page.keyboard.press('Control+v');
        await expectSource(page, 'a cat' + pasted.join(''));
      }
      await page.keyboard.press('Control+z');
      await expectSource(page, 'a cat' + pasted.slice(0, -1).join(''));
      expect(await page.evaluate(() => window.promptBrowserProof.read().errors)).toEqual([]);
    } finally {
      await page.close();
    }
  },
);

test.each(['nodes-1', 'nodes-2'] as const)(
  '%s still pastes the pressed clipboard text when the clipboard changes during its read',
  async (renderer) => {
    const page = await pastePrompt(renderer, 'a cat');
    const failures: string[] = [];
    page.on('pageerror', (error) => failures.push(error.message));
    try {
      await page.evaluate(async () => {
        await navigator.clipboard.writeText(', pasted');
        const read = navigator.clipboard.read.bind(navigator.clipboard);
        // Another application replaces the clipboard after the editor began reading it.
        navigator.clipboard.read = async () => {
          const items = await read();
          await navigator.clipboard.writeText('changed meanwhile');
          return items;
        };
      });
      await page.keyboard.press('Control+v');
      await expectSource(page, 'a cat, pasted');
      expect(failures).toEqual([]);
    } finally {
      await page.close();
    }
  },
);

test.each(['nodes-1', 'nodes-2'] as const)(
  '%s replaces a whole scene list without nesting its retired formatting during the paste',
  async (renderer) => {
    const original = Array.from(
      { length: 26 },
      (_, i) => '**Scene ' + String(i + 1) + '\nforest, snow, dawn, pond, blue sky',
    ).join('\n');
    const replacement = original.replaceAll('forest', '雪');
    const page = await mountPrompt(fixture, renderer, original);
    try {
      const content = page.locator('main .cm-content');
      await content.locator('.sp-reorder-chip').first().waitFor();
      await content.focus();
      await page.keyboard.press('Control+a');
      // Inspect the synchronous paint before the deferred semantic pass can hide stale marks.
      const retired = await content.evaluate((editor, source) => {
        const transfer = new DataTransfer();
        transfer.setData('text/plain', source);
        editor.dispatchEvent(
          new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: transfer }),
        );
        return editor.querySelectorAll('.sp-reorder-chip .sp-reorder-chip').length;
      }, replacement);
      expect(retired).toBe(0);
      await expectSource(page, replacement);
      await page.keyboard.press('Control+z');
      await expectSource(page, original);
      expect(await page.evaluate(() => window.promptBrowserProof.errors())).toEqual([]);
    } finally {
      await page.close();
    }
  },
);
