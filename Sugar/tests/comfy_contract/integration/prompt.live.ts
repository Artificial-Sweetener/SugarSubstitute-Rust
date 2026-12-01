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
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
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

test('queueing one authored scene from the projected prompt submits exactly its own text and saved workflow', async ({
  loaded: page,
}, info) => {
  let content: Locator;
  try {
    content = await openPrompt(page);
  } catch (error) {
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        unreachedBehaviors: ['S16'],
        stage: 'The installed host did not mount the projected prompt editor for the active Cube',
        detail: String(error),
      }),
    });
    throw error;
  }
  const source = 'a castle\n\n**Morning\nsunrise\n\n**Night\nstars';
  await content.locator('.cm-line').first().click();
  await content.press('ControlOrMeta+a');
  await pasteText(content, source);
  const night = content.locator('.cm-line').filter({ hasText: 'stars' });
  await expect(night).toBeVisible();
  await night.click({ button: 'right' });
  const run = page.getByText('Queue this scene', { exact: true });
  await expect(
    run,
    'S16: the second authored scene offers its installed Queue this scene command',
  ).toBeVisible();
  const path = '/sugarcubes/v2/executions/queue';
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().endsWith(path)) requests.push(r.url());
  });
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith(path)),
    run.click(),
  ]);
  const body = (await response.json()) as {
    accepted?: boolean;
    prompt_id: string;
    execution_prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
  };
  const nodes = Object.values(body.execution_prompt ?? {}).filter(
    (n) => n.class_type === 'PrimitiveStringMultiline',
  );
  const history = async () =>
    (await (await page.request.get('/history/' + body.prompt_id)).json())[body.prompt_id];
  await expect
    .poll(history, { message: 'S16: the selected scene is actually executed by Comfy' })
    .toBeTruthy();
  const record = await history();
  const widgetTexts: string[] = [];
  function visit(value: unknown): void {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== 'object') return;
    for (const [key, member] of Object.entries(value)) {
      if (key === 'widgets_values' && Array.isArray(member))
        widgetTexts.push(...member.filter((v): v is string => typeof v === 'string'));
      else if (key === 'sugarcubes_widget_values' && member && typeof member === 'object')
        widgetTexts.push(
          ...Object.values(member).filter((v): v is string => typeof v === 'string'),
        );
      else visit(member);
    }
  }
  visit(record.prompt?.[3]?.extra_pnginfo?.workflow);
  const expected = 'a castle\n\nstars';
  const actual = {
    requests: requests.length,
    accepted: body.accepted,
    executed: nodes.map((n) => n.inputs.value),
    savedSelectedScene: widgetTexts.includes(expected),
    siblingTextSent: widgetTexts.some((text) => text.includes('sunrise')),
  };
  await observeInstalledBehavior(
    info,
    {
      actual,
      promptId: body.prompt_id,
      nativeWorkflow: record.prompt?.[3]?.extra_pnginfo?.workflow,
    },
    actual,
  );
  expect(
    actual,
    'S16: only Night is queued and its execution text and native saved workflow retain the shared prefix and stars',
  ).toEqual({
    requests: 1,
    accepted: true,
    executed: [expected],
    savedSelectedScene: true,
    siblingTextSent: false,
  });
});
