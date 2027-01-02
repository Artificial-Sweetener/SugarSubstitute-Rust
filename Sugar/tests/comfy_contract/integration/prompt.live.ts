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
import { readFile } from 'node:fs/promises';
import { ConditionLog, observeInstalledBehavior } from '../support/InstalledObservation.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import { expectSugarLoaded } from '../support/BrowserStartup.js';
import { expectBrowserError } from '../support/BrowserErrorGate.js';
import type { Locator, Page, Request } from '@playwright/test';
import { expect, expectAppearance, test } from '../support/LiveComfy.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

/** Open the shipped prompt Cube in the installed host and locate its editable document. */
async function openPrompt(page: Page): Promise<Locator> {
  // After a reload Comfy restores the saved workflow late; importing before it lands collides
  // with the restored Cube.
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene');
  await command(page, 'SugarCubes.ToggleMasonry');
  const content = page.locator('.sugarcubes-workflow-masonry .cm-content[contenteditable=true]');
  await expect(content).toHaveText('sunlit garden');
  return content;
}

test(
  'a projected prompt keeps its own dragged height and can return to fitting text',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await page.setViewportSize({ width: 720, height: 900 });
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene\nuse "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Background',
    );
    await command(page, 'SugarCubes.ToggleMasonry');
    const cards = page
      .locator('.sugarcubes-workflow-masonry [data-masonry-card]')
      .filter({ has: page.locator('.cm-content') });
    await expect(cards).toHaveCount(2);
    const card = cards.first();
    const content = card.locator('.cm-content');
    await expect(content).toHaveText('sunlit garden');
    await expect(page.locator('[data-sugarcubes-masonry="true"]').first()).toBeAttached();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const grip = card.getByRole('separator', { name: /Resize/i });
    await expect(grip).toHaveCount(1);
    await expect(
      card.getByTestId('growable-region-handle').filter({ visible: true }),
      'The native widget leaves resizing to the mounted prompt editor',
    ).toHaveCount(0);
    const measure = () =>
      card.evaluate((root) => {
        const editor = root.querySelector<HTMLElement>('.sc-cube-prompt-editor')!;
        return {
          card: root.getBoundingClientRect().height,
          editor: editor.getBoundingClientRect().height,
          value: editor.querySelector('.cm-content')?.textContent,
          graphOwner: !!editor.closest('[data-node-id]'),
        };
      });
    const initial = await measure();
    const box = (await grip.boundingBox())!;
    const x = box.x + box.width / 2,
      y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    const watch = await card.evaluateHandle(async (first) => {
      const surface = first.closest('.sugarcubes-workflow-masonry')!;
      const next = surface.querySelectorAll('[data-masonry-card]')[1]!;
      const extent = first.parentElement!;
      let layouts = 0;
      const count = () => layouts++;
      const read = () => {
        const rect = first.getBoundingClientRect();
        return {
          height: rect.height,
          gap: next.getBoundingClientRect().top - rect.bottom,
          extent: extent.getBoundingClientRect().height,
          animations: next.getAnimations().length + extent.getAnimations().length,
        };
      };
      const frames: ReturnType<typeof read>[] = [];
      // Sample after the surface's own observer, before the changed card can paint.
      const observer = new ResizeObserver(() => frames.push(read()));
      observer.observe(first);
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
      surface.addEventListener('sc-masonry-layout', count);
      return () => {
        observer.disconnect();
        surface.removeEventListener('sc-masonry-layout', count);
        return { frames, layouts, released: read() };
      };
    });
    // Sample both ends of one reversal. Firefox can coalesce several moves between paints.
    const afterPaint = () =>
      card.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
    await page.mouse.move(x, y + 72, { steps: 4 });
    await afterPaint();
    const during = await measure();
    await page.mouse.move(x, y + 16, { steps: 3 });
    await afterPaint();
    await page.mouse.move(x, y + 165, { steps: 3 });
    await page.mouse.move(x, y + 32, { steps: 3 });
    await page.mouse.move(x, y + 240, { steps: 5 });
    await page.mouse.up();
    await afterPaint();
    const drag = await watch.evaluate((finish) => finish());
    await watch.dispose();
    await content.focus();
    const released = await measure();
    // A host-wide transition can keep the previous height until the next paint. Sample
    // inside each event, after the resize handler and before Playwright can miss that frame.
    const heights = await grip.evaluateHandle((handle) => {
      const editor = handle.closest('.sc-cube-prompt-editor')!;
      const samples: number[] = [];
      const sample = () => samples.push(editor.getBoundingClientRect().height);
      handle.addEventListener('keydown', sample, { once: true });
      handle.addEventListener('dblclick', sample, { once: true });
      return samples;
    });
    await grip.press('ArrowUp');
    const keyboard = await measure();
    await grip.dblclick();
    const fitted = await measure();
    const [onKey, onDoubleClick] = await heights.jsonValue();
    await heights.dispose();
    const shrunk = { ...keyboard, immediate: onKey };
    const reset = { ...fitted, immediate: onDoubleClick };
    const follows = (m: typeof initial, dy: number) =>
      Math.abs(m.editor - initial.editor - dy) < 1 && Math.abs(m.card - initial.card - dy) < 1;
    const start = drag.frames[0]!;
    const outcome = {
      synchronized:
        drag.frames.some((frame, i) => i > 0 && frame.height < drag.frames[i - 1]!.height) &&
        [...drag.frames, drag.released].every(
          (frame) =>
            Math.abs(frame.gap - start.gap) < 1 &&
            Math.abs(frame.extent - start.extent - (frame.height - start.height)) < 1,
        ),
      bounded:
        drag.layouts > 0 &&
        drag.layouts < drag.frames.length &&
        drag.frames.every((frame) => frame.animations === 0),
      follows: follows(during, 72),
      retained: follows(released, 240),
      keyboard: follows(shrunk, 224) && shrunk.immediate === shrunk.editor,
      reset: follows(reset, 0) && reset.immediate === reset.editor,
      isolated: [initial, during, released, shrunk, reset].every(
        (m) => !m.graphOwner && m.value === 'sunlit garden',
      ),
    };
    await observeInstalledBehavior(
      info,
      { initial, during, released, shrunk, reset, drag },
      outcome,
    );
    expect(outcome).toEqual({
      synchronized: true,
      bounded: true,
      follows: true,
      retained: true,
      keyboard: true,
      reset: true,
      isolated: true,
    });
  },
);

/**
 * Name the address every worker entry the pack starts is served at, below the pack's web root.
 * The host-access check keeps this record equal to the workers the source starts and declares.
 */
async function deployedWorkerEntries(): Promise<string[]> {
  const ledger = JSON.parse(
    await readFile(new URL('../support/host-dependencies.json', import.meta.url), 'utf8'),
  ) as Record<string, string[]>;
  const prefix = 'worker entry frontend/';
  const entries = [
    ...new Set(
      Object.values(ledger)
        .flat()
        .filter((entry) => entry.startsWith(prefix))
        .map((entry) => '/' + entry.slice(prefix.length).replace(/\.ts$/, '.js')),
    ),
  ];
  if (!entries.length) throw new Error('Missing worker entries in the compatibility inventory.');
  return entries;
}

/** Capture the host's page scripts before any explicit worker entry import by this test. */
async function reloadWithWorkerEntries(page: Page, entries: string[]): Promise<void> {
  const requested = new Set<string>();
  const capture = (request: Request) => {
    if (request.resourceType() === 'script' && request.frame() === page.mainFrame())
      requested.add(request.url());
  };
  page.on('request', capture);
  try {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expectSugarLoaded(page);
  } finally {
    page.off('request', capture);
  }
  const identities = await page.evaluate(async (expected) => {
    const listed = (await (await fetch('/api/extensions')).json()) as string[];
    const results = [];
    for (const entry of expected) {
      const path = '/extensions/SugarCubes' + entry;
      const matches = listed.filter((name) => name === path);
      if (matches.length !== 1) throw new Error(`Expected one listed worker at ${path}`);
      const url = new URL(path, location.origin);
      const first: unknown = await import(url.href);
      const repeated: unknown = await import(url.href);
      const retry: unknown = await import(`${url.href}?realm-retry`);
      results.push({ url: url.href, reused: first === repeated, distinct: first !== retry });
    }
    return results;
  }, entries);
  for (const { url, reused, distinct } of identities) {
    expect(requested.has(url), `Host requested page script ${url}`).toBe(true);
    expect(reused, `Repeated import reused ${url}`).toBe(true);
    expect(distinct, `A different query selected a fresh module for ${url}`).toBe(true);
  }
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

test(
  'projected prompt edits survive canvas shortcuts and remount with the original Unicode text',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const surface = await openPrompt(page);
    await expect(surface, 'Projected prompts do not share graph row heights').toHaveCSS(
      '--sc-row-share',
      '',
    );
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
    const shortcut = await surface.textContent();
    await surface.press('ControlOrMeta+a');
    await pasteText(surface, '夜の庭');
    await expect(surface).toHaveText('夜の庭');
    const edited = await surface.textContent();
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(surface).toBeHidden();
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(surface).toHaveText('夜の庭');
    const reopened = await surface.textContent();
    await test.info().attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ shortcut, edited, reopened }),
    });
  },
);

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

test(
  'the projected prompt keeps a blank line editable between two text lines after remount',
  { tag: '@browser' },
  async ({ loaded: page }) => {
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
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(rows),
      contentType: 'application/json',
    });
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
    await expect
      .poll(caretRow, { message: 'Clicking the last line places the caret in it' })
      .toBe(2);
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
  },
);

test(
  'a focused projected prompt scrolls on wheel while the native graph keeps its zoom',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const editor = await openPrompt(page);
    const scroller = page.locator('.sugarcubes-workflow-masonry .cm-scroller');
    await editor.click();
    await page.keyboard.press('Control+End');
    const lines = Array.from({ length: 96 }, (_, i) => 'wheel line ' + String(i));
    await pasteText(editor, '\n' + lines.join('\n'));
    const geometry = () =>
      scroller.evaluate((el) => ({
        height: el.clientHeight,
        contentHeight: el.scrollHeight,
        top: el.scrollTop,
      }));
    await expect
      .poll(
        async () => {
          const { height, contentHeight } = await geometry();
          return contentHeight > height;
        },
        { message: 'The pasted multiline prompt must overflow before testing the wheel' },
      )
      .toBe(true);
    await page.keyboard.press('Control+Home');
    await scroller.evaluate((el) => el.scrollTo({ top: 0, behavior: 'instant' }));
    await expect.poll(async () => (await geometry()).top).toBe(0);
    const zoom = () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        return (app as unknown as { canvas: { ds: { scale: number } } }).canvas.ds.scale;
      });
    const before = await zoom();
    expect(before).toBeGreaterThan(0);
    const marker = await editor.evaluate((el) =>
      el.closest('[data-capture-wheel]')?.getAttribute('data-capture-wheel'),
    );
    await test.info().attach('measured-host-state', {
      body: JSON.stringify({
        phase: 'before wheel',
        capture: marker,
        zoom: before,
        geometry: await geometry(),
      }),
      contentType: 'application/json',
    });
    await scroller.hover();
    await page.mouse.wheel(0, 240);
    await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    const promptScrolled = await scroller.evaluate((el) => el.scrollTop > 0);
    await page.keyboard.press('Control+End');
    await expect(editor).toContainText('wheel line 95');
    const observed = {
      capture: marker,
      zoomBefore: before,
      zoomAfter: await zoom(),
      promptScrolled,
      retainedText: (await editor.textContent())?.includes('wheel line 95') ?? false,
    };
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(observed),
      contentType: 'application/json',
    });
    expect(observed).toEqual({
      capture: 'true',
      zoomBefore: before,
      zoomAfter: before,
      promptScrolled: true,
      retainedText: true,
    });
  },
);

test(
  'the projected prompt commits an exact emphasis weight to the saved workflow and restores it on remount',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const source = 'a cat, (bright eyes:1.2), tail';
    const edited = 'a cat, (bright eyes:1.45), tail';
    const measurements: Record<string, unknown> = {};
    try {
      measurements.phase = 'mount projected prompt';
      const content = await openPrompt(page);
      measurements.phase = 'render emphasis widget';
      await content.locator('.cm-line').first().click();
      await content.press('ControlOrMeta+a');
      await pasteText(content, source);
      const weight = content.locator('.sp-emphasis-weight .sp-weight-value');
      await expect(weight).toBeVisible();
      measurements.originalLabel = await weight.textContent();
      const spacers = await weight.evaluate((label) => {
        const line = label.closest('.cm-line');
        return Array.from(line?.querySelectorAll('img.cm-widgetBuffer') ?? [], (image) => {
          const box = image.getBoundingClientRect();
          const style = getComputedStyle(image);
          return {
            source: image.getAttribute('src'),
            sourceSet: image.getAttribute('srcset'),
            width: box.width,
            height: box.height,
            fontSize: Number.parseFloat(style.fontSize),
            display: style.display,
            hiddenFromReader: image.getAttribute('aria-hidden'),
          };
        });
      });
      measurements.spacers = spacers;
      expect(
        spacers.length,
        'CodeMirror places caret spacers beside the projected emphasis widgets',
      ).toBeGreaterThan(0);
      for (const spacer of spacers) {
        expect.soft(spacer).toMatchObject({
          source: null,
          sourceSet: null,
          width: 0,
          display: 'inline',
          hiddenFromReader: 'true',
        });
        expect.soft(spacer.height).toBeGreaterThan(0);
        expect.soft(Math.abs(spacer.height - spacer.fontSize)).toBeLessThan(1);
      }
      measurements.phase = 'focus exact weight input';
      await weight.dblclick();
      const draft = content.locator('input.sp-exact-weight-input');
      await expect(draft).toBeFocused();
      measurements.draft = await draft.inputValue();
      await draft.press('ControlOrMeta+a');
      await draft.pressSequentially('1.45');
      await draft.press('Enter');
      measurements.phase = 'commit and return prompt focus';
      await expect(content).toBeFocused();
      await expect(weight).toHaveText('1.45');
      measurements.phase = 'save native workflow';
      measurements.saved = await page.evaluate(async (expected) => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as { graph: { serialize(): unknown } };
        const workflow: unknown = host.graph.serialize();
        function containsSource(value: unknown): boolean {
          if (value === expected) return true;
          if (!value || typeof value !== 'object') return false;
          return Object.values(value).some(containsSource);
        }
        return containsSource(workflow);
      }, edited);
      expect(measurements.saved, 'The serialized workflow contains the exact edited prompt').toBe(
        true,
      );
      measurements.phase = 'remount projected prompt';
      await command(page, 'SugarCubes.ToggleMasonry');
      await expect(content).toBeHidden();
      await command(page, 'SugarCubes.ToggleMasonry');
      await expect(weight).toHaveText('1.45');
      measurements.restoredLabel = await weight.textContent();
      measurements.phase = 'complete';
    } finally {
      await info.attach('measured-host-state', {
        body: JSON.stringify(measurements),
        contentType: 'application/json',
      });
    }
  },
);

test(
  'the mounted prompt spellchecker retains added words and applies the saved feature switch',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const prefs = 'SugarCubes.PromptEditor.Preferences';
    const words = 'SugarCubes.PromptEditor.SpellingWords';
    const settings = async () => {
      const response = await request.get('/api/settings');
      await expect(response).toBeOK();
      return (await response.json()) as Record<string, unknown>;
    };
    const before = await settings();
    const seed = async (data: Record<string, unknown>) =>
      expect(await request.post('/api/settings', { data })).toBeOK();
    const edit = async () => {
      const content = await openPrompt(page);
      await content.locator('.cm-line').first().click();
      await content.press('ControlOrMeta+a');
      await pasteText(content, 'zorblax beautful garden');
      return content;
    };
    const diagnostic = (word: string) =>
      page.locator('.sp-spelling-diagnostic:visible').filter({ hasText: word }).first();
    const log = new ConditionLog();
    // What the server stores and what the editor underlines at one point of the scenario.
    const reached = async (phase: string) => {
      const stored = await settings();
      const preferences = stored[prefs];
      log.step('persistence', {
        phase,
        words: stored[words],
        spellcheck:
          isRecord(preferences) && isRecord(preferences.allowed)
            ? preferences.allowed.spellcheck
            : null,
        marked: [
          ...new Set(await page.locator('.sp-spelling-diagnostic:visible').allTextContents()),
        ].sort(),
      });
    };
    // ComfyUI imports every module the pack serves into its page, worker entries included; an
    // entry's top level must subscribe nothing there, however often it is imported.
    const workerEntries = await deployedWorkerEntries();
    await page.addInitScript((entries) => {
      const installed: string[] = [];
      Object.defineProperty(window, '__sugarWorkerEntryListeners', { value: installed });
      const add = EventTarget.prototype.addEventListener;
      EventTarget.prototype.addEventListener = function (
        this: EventTarget,
        type: string,
        listener: EventListenerOrEventListenerObject | null,
        options?: boolean | AddEventListenerOptions,
      ) {
        const stack = new Error().stack ?? '';
        if (this === window && entries.some((entry) => stack.includes(entry))) installed.push(type);
        add.call(this, type, listener, options);
      };
    }, workerEntries);
    const workerEntryListeners = () =>
      page.evaluate(
        () =>
          (window as unknown as { __sugarWorkerEntryListeners: string[] })
            .__sugarWorkerEntryListeners,
      );
    // The dictionary the worker reads, refused with a 503 while `outage` holds; the page reports
    // each refusal, which this scenario provokes on purpose.
    expectBrowserError(info, 'HTTP 503');
    const dictionary = { outage: true, refused: 0, served: 0 };
    const dictionaryRoute = '**/spellcheck/en_US.dic';
    await page.context().route(dictionaryRoute, async (route) => {
      if (!dictionary.outage) {
        dictionary.served += 1;
        await route.continue();
        return;
      }
      dictionary.refused += 1;
      await route.fulfill({ status: 503, body: 'dictionary outage' });
    });
    const marks = async () =>
      [...new Set(await page.locator('.sp-spelling-diagnostic:visible').allTextContents())].sort();
    const spellcheckWorkers = () =>
      page.workers().filter((worker) => worker.url().includes('/spellcheck/SpellcheckWorker.js'))
        .length;
    try {
      await seed({ [prefs]: null, [words]: [] });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expectSugarLoaded(page);
      await page.evaluate(() => Object.defineProperty(window, '__sugarSpellingPage', { value: 1 }));
      const outage = await edit();
      await expect
        .poll(() => dictionary.refused, 'The worker asked for the dictionary and was refused')
        .toBeGreaterThan(0);
      await outage.press('End');
      await outage.pressSequentially(' moss');
      const typed = () => editableRows(outage.locator('.cm-line'));
      await expect
        .poll(typed, { message: 'Editing works while the dictionary is unavailable' })
        .toEqual(['zorblax beautful garden moss']);
      log.step('missing-dictionary', {
        phase: 'outage',
        edited: (await typed()).join('\n') === 'zorblax beautful garden moss',
        marked: await marks(),
      });
      dictionary.outage = false;
      // The retry follows use. An unchanged prompt is not checked again, so each attempt writes
      // a prompt of its own, ending in a different correctly spelt word.
      const endings = ['meadow', 'forest', 'river', 'garden'];
      let attempt = 0;
      const rewrite = async (prompt: Locator) => {
        const ending = endings[attempt++ % endings.length] ?? 'garden';
        await prompt.press('ControlOrMeta+a');
        await pasteText(prompt, `zorblax beautful ${ending}`);
      };
      await expect
        .poll(
          async () => {
            await rewrite(outage);
            return dictionary.served;
          },
          { message: 'Editing asks for the restored dictionary', intervals: [500, 1_000, 2_000] },
        )
        .toBeGreaterThan(0);
      // The prompt written while it loaded may have been checked before it was ready.
      await rewrite(outage);
      await expect(diagnostic('beautful'), 'Spelling resumes on the same page').toBeVisible();
      log.step('missing-dictionary', {
        phase: 'restored',
        attempts: attempt,
        refused: dictionary.refused,
        samePage: await page.evaluate(() => '__sugarSpellingPage' in window),
        workers: spellcheckWorkers(),
        served: dictionary.served > 0,
        marked: await marks(),
      });
      dictionary.outage = true;
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expectSugarLoaded(page);
      const refusedBefore = dictionary.refused;
      const persistent = await edit();
      const keepEditing = async () => {
        await persistent.press('End');
        await persistent.pressSequentially('s');
        await persistent.press('Backspace');
      };
      // Steady editing reaches the first load and both short retry waits; the last wait is long.
      await expect
        .poll(
          async () => {
            await keepEditing();
            return dictionary.refused - refusedBefore;
          },
          { message: 'Editing retries the dictionary', intervals: [500] },
        )
        .toBe(3);
      const loads = dictionary.refused - refusedBefore;
      for (let edit = 0; edit < 12; edit++) await keepEditing();
      log.step('missing-dictionary', {
        phase: 'persistent outage',
        loads,
        withinBudget: loads === 3,
        quietAfterEditing: dictionary.refused - refusedBefore === loads,
        workers: spellcheckWorkers(),
        edited:
          (await editableRows(persistent.locator('.cm-line'))).join('\n') ===
          'zorblax beautful garden',
        marked: await marks(),
      });
      dictionary.outage = false;
      await page.context().unroute(dictionaryRoute);
      await seed({ [prefs]: null, [words]: [] });
      await reloadWithWorkerEntries(page, workerEntries);
      await edit();
      await expect(diagnostic('beautful')).toBeVisible();
      await expect(diagnostic('zorblax')).toBeVisible();
      await reached('typed');
      expect(
        await workerEntryListeners(),
        'The spellchecker answers from its dedicated worker and no worker entry subscribes the page',
      ).toEqual([]);
      await diagnostic('zorblax').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Add to dictionary', exact: true }).click();
      await expect.poll(async () => (await settings())[words]).toEqual(['zorblax']);
      await expect(diagnostic('zorblax')).toBeHidden();
      await expect(diagnostic('beautful')).toBeVisible();
      await reached('added');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expectSugarLoaded(page);
      await edit();
      await expect(diagnostic('beautful')).toBeVisible();
      await expect(
        diagnostic('zorblax'),
        'A new editor session recognizes the personal word',
      ).toBeHidden();
      await reached('reloaded');
      await command(page, 'Comfy.ShowSettingsDialog');
      const dialog = page.getByTestId('settings-dialog');
      const workspace = dialog.locator('.sc-sw[data-mode="page"]');
      if (!(await workspace.isVisible()))
        await dialog
          .locator('[data-nav-id]')
          .filter({ hasText: /^SugarCubes$/i })
          .click();
      await workspace.getByRole('tab', { name: 'Prompt Editing' }).click();
      const toggle = workspace
        .locator('[data-row="prompt_editing.features.spellcheck"]')
        .getByRole('switch');
      await expect(toggle).toBeChecked();
      await toggle.click();
      await expect(toggle).not.toBeChecked();
      await expect
        .poll(async () => (await settings())[prefs])
        .toMatchObject({ allowed: { spellcheck: false } });
      await dialog.getByRole('button', { name: 'Close dialog' }).click();
      await expect(
        diagnostic('beautful'),
        'Turning off spelling clears the existing underline',
      ).toBeHidden();
      await reached('switched off');
    } finally {
      // A failed run keeps the phases it reached.
      await info.attach('measured-host-state', {
        body: JSON.stringify({ conditions: log.conditions }),
        contentType: 'application/json',
      });
      await page.context().unroute(dictionaryRoute);
      await seed({ [prefs]: before[prefs] ?? null, [words]: before[words] ?? [] });
    }
  },
);

test(
  'queueing one authored scene from the projected prompt submits exactly its own text and saved workflow',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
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
      (await (await page.request.get('/api/history/' + body.prompt_id)).json())[body.prompt_id];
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
  },
);
