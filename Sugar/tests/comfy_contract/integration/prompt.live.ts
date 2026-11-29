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
/** Edit a genuine Cube prompt through the native widget and SugarPrompt's browser editor. */
import type { Locator, Page } from '@playwright/test';
import { expect, expectAppearance, test } from '../support/LiveComfy.js';
import { command, importIntoBlank, setting } from '../support/NativeWorkflow.js';

/** Open the shipped prompt Cube in the installed host and locate its editable document. */
async function openPrompt(page: Page): Promise<Locator> {
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene');
  await command(page, 'SugarCubes.ToggleMasonry');
  const content = page.locator('.sugarcubes-workflow-masonry .cm-content[contenteditable=true]');
  await expect(content).toHaveText('sunlit garden');
  return content;
}

/** Drive the editor through the clipboard event produced by the browser. */
async function pasteText(content: Locator, text: string): Promise<void> {
  await content.evaluate((editor, text) => {
    const paste = new ClipboardEvent('paste', {
      bubbles: true,
      cancelable: true,
      clipboardData: new DataTransfer(),
    });
    // Firefox supplies its own DataTransfer when constructing a paste event.
    if (!paste.clipboardData) throw new Error('Missing browser clipboard data');
    paste.clipboardData.setData('text/plain', text);
    editor.dispatchEvent(paste);
  }, text);
}

test('projected prompt edits survive canvas shortcuts and remount with the original Unicode text', async ({
  loaded: page,
}) => {
  const surface = await openPrompt(page);
  await expectAppearance(
    page.locator('.sugarcubes-workflow-masonry .cm-editor'),
    'projected-prompt',
  );
  await surface
    .locator('.cm-line')
    .first()
    .click({ position: { x: 8, y: 6 } });
  await expect(surface).toBeFocused();
  await surface.press('ControlOrMeta+a');
  await expect(surface).toBeFocused();
  await surface.press('k');
  await expect(surface).toHaveText('k');
  await surface.press('ControlOrMeta+a');
  await pasteText(surface, '夜の庭');
  await expect(surface).toHaveText('夜の庭');
  await command(page, 'SugarCubes.ToggleMasonry');
  await expect(surface).toBeHidden();
  await command(page, 'SugarCubes.ToggleMasonry');
  await expect(surface).toHaveText('夜の庭');
});

/** Read the editable text of these fixture lines without the autocomplete ghost or caret spacers. */
function editableRows(lines: Locator): Promise<string[]> {
  return lines.evaluateAll((elements) =>
    elements.map((line) => {
      const copy = line.cloneNode(true);
      if (!(copy instanceof Element)) throw new Error('Expected an editor line');
      for (const decoration of copy.querySelectorAll('[aria-hidden="true"]')) decoration.remove();
      return (copy.textContent ?? '').replaceAll('\u200b', '');
    }),
  );
}

test('the projected prompt keeps a blank line editable between two text lines after remount', async ({
  loaded: page,
}) => {
  const content = await openPrompt(page);
  await content.locator('.cm-line').first().click();
  await content.press('ControlOrMeta+a');
  await pasteText(content, 'top\n\nbottom');
  const lines = content.locator('.cm-line');
  await expect.poll(() => editableRows(lines)).toEqual(['top', '', 'bottom']);
  const rows = await lines.evaluateAll((elements) =>
    elements.map((element) => ({
      text: element.textContent,
      top: element.getBoundingClientRect().top,
      height: element.getBoundingClientRect().height,
      lineHeight: getComputedStyle(element).lineHeight,
    })),
  );
  await test
    .info()
    .attach('measured-host-state', { body: JSON.stringify(rows), contentType: 'application/json' });
  const [first, blank, last] = rows;
  if (!first || !blank || !last) throw new Error('Expected two text rows and one blank row');
  expect(blank.height).toBeGreaterThan(0);
  expect(Math.abs(blank.height - first.height)).toBeLessThan(1);
  expect(Math.abs(last.top - blank.top - blank.height)).toBeLessThan(1);
  await lines.last().click({ position: { x: 3, y: 6 } });
  await expect(content).toBeFocused();
  const caretRow = () =>
    content.evaluate((editor) => {
      const anchor = editor.ownerDocument.getSelection()?.anchorNode;
      const line = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest(
        '.cm-line',
      );
      return line ? Array.from(editor.querySelectorAll('.cm-line')).indexOf(line) : -1;
    });
  await expect.poll(caretRow, { message: 'Clicking the last line places the caret in it' }).toBe(2);
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(caretRow, { message: 'One Up from the last line selects the blank middle line' })
    .toBe(1);
  await page.keyboard.press('x');
  await expect.poll(() => editableRows(lines)).toEqual(['top', 'x', 'bottom']);
  await command(page, 'SugarCubes.ToggleMasonry');
  await expect(content).toBeHidden();
  await command(page, 'SugarCubes.ToggleMasonry');
  await expect.poll(() => editableRows(lines)).toEqual(['top', 'x', 'bottom']);
});
