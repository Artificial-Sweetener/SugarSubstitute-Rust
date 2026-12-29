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
 * Hold cards, prompts and settings to the look they have on the control host, on every host.
 *
 * SugarCubes' own styles draw these the same whatever a newer ComfyUI frontend changes, so their
 * reference `card-look-*` is the control's and never a newer host's. The Comfy style is left out:
 * it follows ComfyUI's own look. Each part is measured in what a person sees (painted colours,
 * type, size and place on the card), so a different element tree alone is no difference.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { observeAbsentForm, observeInstalledBehavior } from '../support/InstalledObservation.js';
import { expect, test } from '../support/LiveComfy.js';
import {
  command,
  importIntoBlank,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

/** One measured part per name, such as `Width caption` or `header`. */
type Look = Record<string, string>;

/** Two native cards without a field whose control ComfyUI chooses by version, such as a colour. */
const CARDS = [
  { type: 'EmptyLatentImage', title: 'Empty Latent Image', captions: ['width', 'batch_size'] },
  { type: 'ImageScale', title: 'Upscale Image', captions: ['upscale_method', 'crop'] },
  { type: 'CLIPTextEncode', title: 'CLIP Text Encode (Prompt)', captions: [] },
] as const;

/** Measure one card on the graph or on the wall. */
function measureCard(card: Element, captions: readonly string[]): Look {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgba = (color: string) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return a ? `${r},${g},${b},${a}` : 'none';
  };
  const round = (value: number) => Math.round(value);
  const origin = card.getBoundingClientRect();
  const scale = origin.width / (card as HTMLElement).offsetWidth || 1;
  const place = (element: Element) => {
    const box = element.getBoundingClientRect();
    return `${round((box.left - origin.left) / scale)},${round((box.top - origin.top) / scale)}`;
  };
  const size = (element: Element) => {
    const box = element.getBoundingClientRect();
    return `${round(box.width / scale)}x${round(box.height / scale)}`;
  };
  const type = (element: Element) => {
    const style = getComputedStyle(element);
    return `${style.fontFamily.split(',')[0]!.replace(/"/g, '')} ${style.fontSize} ${style.fontWeight} ${rgba(style.color)}`;
  };
  /** The element that holds exactly this text itself, not through a child, a visible one first. */
  const shows = (root: Element, text: string) => {
    const plain = (value: string | null) => value?.trim().toLowerCase().replace(/ /g, '_');
    const holding = [...root.querySelectorAll('*')].filter(
      (element) =>
        plain(element.textContent) === plain(text) &&
        ![...element.children].some((child) => plain(child.textContent) === plain(text)),
    );
    return holding.find((element) => element.getClientRects().length > 0) ?? holding[0];
  };
  /** The nearest box around a control that is drawn: filled, framed or underlined. */
  const frame = (control: Element, row: Element) => {
    for (
      let element: Element | null = control;
      element && element !== row;
      element = element.parentElement
    ) {
      const style = getComputedStyle(element);
      if (rgba(style.backgroundColor) !== 'none' || Number.parseFloat(style.borderBottomWidth) > 0)
        return element;
    }
    return control;
  };
  const surface = (element: Element) => {
    const style = getComputedStyle(element);
    return `${size(element)} at ${place(element)} fill ${rgba(style.backgroundColor)} radius ${style.borderTopLeftRadius}`;
  };
  const look: Look = { card: `${size(card)} fill ${rgba(getComputedStyle(card).backgroundColor)}` };
  const header = card.querySelector('[data-testid^="node-header-"]');
  if (header) {
    look.header = surface(header);
    const title = shows(header, (card as HTMLElement).dataset.measuredTitle ?? '');
    if (title) look.title = `${type(title)} at ${place(title)}`;
  }
  for (const caption of captions) {
    // The row in the field list: the field itself, or the grid some versions wrap it in.
    const row = [...card.querySelectorAll('[data-testid="node-widgets"] > *')].find((candidate) =>
      shows(candidate, caption),
    );
    const label = row && shows(row, caption);
    if (!row || !label) {
      look[caption] = 'missing';
      continue;
    }
    look[caption] = `${size(row)} at ${place(row)}`;
    // GIMP's slider draws the caption itself, so the native one is hidden.
    look[caption + ' caption'] = label.getClientRects().length
      ? `${type(label)} at ${place(label)}`
      : 'drawn by the control';
    const control = [...row.querySelectorAll('input, [role="combobox"]')].find(
      (candidate) => candidate.getClientRects().length > 0,
    );
    if (control) {
      look[caption + ' value'] = type(control);
      look[caption + ' control'] = surface(frame(control, row));
    }
  }
  const prompt = card.querySelector('.cm-content, textarea');
  if (prompt) {
    look.prompt = type(prompt);
    look['prompt box'] = surface(frame(prompt, card));
  }
  return look;
}

/** Measure the settings window: its page list, heading and the surface of a setting. */
function measureSettings(workspace: Element): Look {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const rgba = (color: string) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = color;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return a ? `${r},${g},${b},${a}` : 'none';
  };
  const describe = (element: Element | null | undefined) => {
    if (!element) return 'missing';
    const box = element.getBoundingClientRect(),
      style = getComputedStyle(element);
    return `${Math.round(box.width)}x${Math.round(box.height)} fill ${rgba(style.backgroundColor)} ${style.fontFamily.split(',')[0]!.replace(/"/g, '')} ${style.fontSize} ${style.fontWeight} ${rgba(style.color)}`;
  };
  const navigation = workspace.querySelector('[aria-label="Settings pages"]');
  return {
    window: describe(workspace),
    'page list': describe(navigation).replace(/x\d+ /, ' wide '),
    'page entry': describe(navigation?.querySelector('[aria-current="page"]')),
    heading: describe(workspace.querySelector('h1, h2')).replace(/^\d+x/, 'x'),
    search: describe(workspace.querySelector('input[type="search"], [role="searchbox"]')),
  };
}

/** Read a look until two readings agree, because cards settle over a few layout passes. */
async function settled(read: () => Promise<Look>): Promise<Look> {
  let previous = '',
    look: Look = {};
  await expect
    .poll(
      async () => {
        look = await read();
        const current = JSON.stringify(look);
        const same = current === previous && !Object.values(look).includes('missing');
        previous = current;
        return same;
      },
      { message: 'the measured surface settles', timeout: OPERATION_HANG_GUARD_MS },
    )
    .toBe(true);
  return look;
}

async function readCards(page: Page, surface: string): Promise<Record<string, Look>> {
  const looks: Record<string, Look> = {};
  for (const { title, captions } of CARDS) {
    const card = page
      .locator(surface)
      .filter({ has: page.locator('[data-testid^="node-header-"]', { hasText: title }) });
    await expect(card).toBeVisible();
    await card.evaluate((element, title) => {
      (element as HTMLElement).dataset.measuredTitle = title;
    }, title);
    looks[title] = await settled(() => card.evaluate(measureCard, [...captions]));
  }
  return looks;
}

async function loadBlankGraph(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    await (app as unknown as { loadGraphData(data: unknown): Promise<void> }).loadGraphData({
      version: 0.4,
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      extra: {},
    });
  });
}

/** Add the measured cards to the open graph, or to the first Cube on it. */
async function placeCards(page: Page, inCube: boolean): Promise<void> {
  await page.evaluate(
    async ({ types, inCube }) => {
      const { app } = await import('/scripts/app.js');
      interface Graph {
        _nodes: Node[];
        add(node: Node): void;
      }
      interface Node {
        pos: number[];
        size: number[];
        subgraph?: Graph;
      }
      const host = app as unknown as {
        graph: Graph;
        canvas: {
          ds: { scale: number; offset: number[] };
          setDirty(foreground: boolean, background: boolean): void;
          emitBeforeChange?(): void;
          emitAfterChange?(): void;
        };
      };
      const graph = inCube ? host.graph._nodes.find((node) => node.subgraph)?.subgraph : host.graph;
      if (!graph) throw new Error('The imported Cube has no native subgraph.');
      host.canvas.emitBeforeChange?.();
      for (const [index, type] of types.entries()) {
        const node = window.LiteGraph!.createNode(type) as unknown as Node;
        node.pos = [40 + 340 * index, 330];
        // Comfy chooses another default height for a prompt by version.
        if (type === 'CLIPTextEncode') node.size = [400, 200];
        graph.add(node);
      }
      host.canvas.emitAfterChange?.();
      host.canvas.ds.scale = 1;
      host.canvas.ds.offset[0] = 40;
      host.canvas.ds.offset[1] = 0;
      host.canvas.setDirty(true, true);
    },
    { types: CARDS.map((card) => card.type), inCube },
  );
}

for (const style of ['fluent', 'spectrum', 'photopro', 'gimp'] as const) {
  test(
    `${style} cards and settings keep the look of the control on the graph and on the wall`,
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      await waitForWorkflowRestore(page);
      await setting(page, 'Comfy.VueNodes.Enabled', true);
      await setting(page, 'SugarCubes.Appearance.VisualStyle', style);
      await expect(page.locator('html')).toHaveAttribute('data-sc-visual-style', style);
      await loadBlankGraph(page);
      await placeCards(page, false);
      await page.mouse.move(5, 895);
      const graph = await readCards(page, '#graph-canvas-container .lg-node:visible');
      await importIntoBlank(
        page,
        'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
      );
      await placeCards(page, true);
      // The frame puts Comfy's own sidebar away, whose width differs between versions.
      await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
      await command(page, 'SugarCubes.ToggleMasonry');
      // The wall is laid out behind the graph first; SugarCubes marks the graph once it shows.
      await expect(page.locator('[data-sugarcubes-masonry="true"]').first()).toBeAttached();
      const wall = await readCards(page, '.sugarcubes-workflow-masonry .lg-node:visible');
      await page
        .locator('header.sc-substitute-frame .sc-app-orb[aria-label="Application menu"]')
        .click();
      await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
      const workspace = page.getByTestId('settings-dialog').locator('.sc-sw[data-mode="frame"]');
      await expect(workspace.getByRole('navigation', { name: 'Settings pages' })).toBeVisible();
      await page.mouse.move(5, 895);
      const settings = await settled(() => workspace.evaluate(measureSettings));
      const measured = { graph, wall, settings };
      await observeInstalledBehavior(info, measured, measured);
      const name = `card-look-${style}.json`;
      const accepted = await readFile(
        path.join(
          path.dirname(info.file),
          '..',
          'support',
          'reference-images',
          info.project.name,
          name,
        ),
        'utf8',
      ).then(
        (text) => JSON.parse(text) as typeof measured,
        () => null,
      );
      if (accepted)
        for (const [surface, look] of Object.entries(measured))
          expect
            .soft(look, `Look drift on the ${surface}: this host against the control`)
            .toEqual(accepted[surface as keyof typeof measured]);
      expect(JSON.stringify(measured, null, 2)).toMatchSnapshot(name);
    },
  );
}

/**
 * From frontend 1.61 a prompt row has a handle, and Comfy keeps the height it is dragged to. A
 * SugarCubes style shares the card's height among the rows itself, so the drag has to hold there.
 */
test(
  'a prompt row dragged taller follows the pointer and leaves its neighbor alone in a SugarCubes style',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    await loadBlankGraph(page);
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        graph: { add(node: unknown): void };
        canvas: { ds: { scale: number; offset: number[] }; setDirty(a: boolean, b: boolean): void };
      };
      const node = window.LiteGraph!.createNode('CLIPTextEncodeFlux') as unknown as {
        pos: number[];
        size: number[];
      };
      node.pos = [340, 230];
      host.graph.add(node);
      node.size = [420, 420];
      host.canvas.ds.scale = 1;
      host.canvas.ds.offset[0] = 40;
      host.canvas.ds.offset[1] = 0;
      host.canvas.setDirty(true, true);
    });
    const card = page.locator('#graph-canvas-container .lg-node:visible');
    const prompts = card
      .locator('[data-testid="node-widget"]')
      .filter({ has: page.locator('textarea, .cm-content') });
    await expect(prompts).toHaveCount(2);
    const heights = async () => {
      const measured: number[] = [];
      for (const part of [card, prompts.nth(0), prompts.nth(1)])
        measured.push(Math.round((await part.boundingBox())!.height));
      return measured;
    };
    let before: number[] = [];
    await expect
      .poll(async () => {
        const last = before;
        before = await heights();
        return JSON.stringify(last) === JSON.stringify(before);
      })
      .toBe(true);
    const handle = prompts.nth(0).getByRole('separator');
    if (!(await handle.count())) {
      await observeAbsentForm(
        info,
        'S193',
        { handles: 0, heights: before },
        { capability: 'The installed frontend gives a prompt row no height of its own' },
      );
      return;
    }
    const box = (await handle.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 30, { steps: 4 });
    await page.mouse.move(x, y + 60, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await heights())[1]! > before[1]!).toBe(true);
    const after = await heights();
    const grown = after.map((height, index) => height - before[index]!);
    const near = (value: number, expected: number) => Math.abs(value - expected) <= 1;
    const outcome = {
      cardFollows: near(grown[0]!, 60),
      draggedFollows: near(grown[1]!, 60),
      neighborKept: near(grown[2]!, 0),
      // Comfy adds the title to the stored height; nothing of ours may push the card past it.
      cardKeepsItsSize: near(before[0]!, 450),
    };
    await observeInstalledBehavior(info, { before, after }, outcome);
    expect(
      outcome,
      'The dragged row and the card grow by the drag, the other row keeps its height',
    ).toEqual({
      cardFollows: true,
      draggedFollows: true,
      neighborKept: true,
      cardKeepsItsSize: true,
    });
  },
);
