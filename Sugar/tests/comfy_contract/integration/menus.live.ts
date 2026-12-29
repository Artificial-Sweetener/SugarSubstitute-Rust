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
/** Exercise menus that span the native graph canvas, contributed actions and projected fields. */
import { fluentDarkMenuValues, nativeMenuRoles } from '../support/NativeMenuRoles.js';
import {
  NATIVE_TOOLTIP_ARROW,
  NATIVE_TOOLTIP_TEXT,
  nativeTooltip,
} from '../support/NativeTooltips.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { test, expect, expectAppearance } from '../support/LiveComfy.js';
import {
  command,
  setting,
  importIntoBlank,
  loadWorkflow,
  selectOnlyWorkflowNode,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

for (const vue of [false, true]) {
  test(`Nodes ${vue ? '2.0' : '1.0'} native graph context menu exposes Cube authoring and dismisses on a graph click`, async ({
    loaded: page,
  }) => {
    await setting(page, 'Comfy.VueNodes.Enabled', vue);
    await loadWorkflow(page);
    const header = page.getByTestId('node-header-1');
    if (vue) await expect(header).toBeVisible();
    else await expect(header).toBeHidden();
    const mounted = await header.isVisible();
    const canvas = page.locator('#graph-canvas');
    await canvas.click({ button: 'right', position: { x: 115, y: 340 } });
    const action = page.getByText('Create Empty SugarCube', { exact: true });
    await expect(action).toBeVisible();
    const label = await action.innerText();
    await canvas.click({ position: { x: 45, y: 320 } });
    await expect(action).toBeHidden();
    const dismissed = await action.isHidden();
    await observeInstalledBehavior(
      test.info(),
      { vue, mounted, label, dismissed },
      { mounted, label, dismissed },
    );
    expect(label.trim()).toBe('Create Empty SugarCube');
  });
}

test('selecting and clearing a native card changes the registered Cube authoring actions', async ({
  loaded: page,
}) => {
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await loadWorkflow(page);
  const header = page.getByTestId('node-header-1');
  await expect(header).toBeVisible();
  const selection = () =>
    page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        canvas: { selectedItems: Set<{ id?: number | string }> };
        extensions: { name: string; getCanvasMenuItems?(canvas: object): { content: string }[] }[];
      };
      const extension = host.extensions.find((entry) => entry.name === 'SugarCubes.UI');
      if (!extension?.getCanvasMenuItems)
        throw new Error('SugarCubes.UI has no registered canvas menu hook');
      return {
        nodes: [...host.canvas.selectedItems].map((item) => String(item.id)),
        actions: extension.getCanvasMenuItems(host.canvas).map((item) => item.content),
      };
    });
  const empty = { nodes: [], actions: ['Create Empty SugarCube'] };
  await expect
    .poll(selection, { message: 'Initial graph selection and registered actions' })
    .toEqual(empty);
  await header.click();
  const active = {
    nodes: ['1'],
    actions: ['Create Empty SugarCube', 'Create SugarCube from Selection'],
  };
  await expect
    .poll(selection, { message: 'The selected ordinary node enables Cube creation' })
    .toEqual(active);
  const observed = await selection();
  await page.locator('#graph-canvas').click({ position: { x: 90, y: 460 } });
  await expect
    .poll(selection, { message: 'Clearing the graph selection removes only the selection action' })
    .toEqual(empty);
  await test.info().attach('measured-host-state', {
    body: JSON.stringify({ selected: observed, cleared: await selection() }),
    contentType: 'application/json',
  });
});

test(
  "a right-click on a projected card's fields opens Comfy's node menu",
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
    await command(page, 'SugarCubes.ToggleMasonry');
    const row = page
      .locator('.sugarcubes-workflow-masonry')
      .getByTestId('node-widget')
      .filter({ has: page.getByText(/^batch_size$/i) });
    const caption = row.getByText(/^batch_size$/i);
    const entries = page.getByRole('menuitem');
    const opened: Record<string, string[]> = {};
    for (const [place, open] of [
      ['caption', () => caption.click({ button: 'right' })],
      ['row edge', () => row.click({ button: 'right', position: { x: 2, y: 4 } })],
    ] as const) {
      await open();
      await expect(
        entries.filter({ hasText: /^\s*(Rename|Duplicate)\b/ }).first(),
        `the right-click on the ${place} reaches Comfy's own node menu`,
      ).toBeVisible();
      opened[place] = (await entries.allInnerTexts()).map((label) => label.trim());
      await page.keyboard.press('Escape');
      await expect(entries).toHaveCount(0);
    }
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ opened }),
    });
  },
);

test(
  'a right-click on a card opens the node menu of the Cube that shows it',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    const source = 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as ';
    await importIntoBlank(page, `${source}First\n${source}Second`);
    const entries = page.getByRole('menuitem');
    const select = (title: string) =>
      page.evaluate(async (wanted) => {
        const { app } = await import('/scripts/app.js');
        interface Item {
          title: string;
        }
        const host = app as unknown as {
          graph: { _nodes: Item[] };
          canvas: { selectItems(items: Item[]): void };
        };
        host.canvas.selectItems(host.graph._nodes.filter((node) => node.title === wanted));
      }, title);
    const selected = () =>
      page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as { canvas: { selectedItems: Set<{ title: string }> } };
        return [...host.canvas.selectedItems].map((item) => item.title);
      });
    const opened: Record<string, string[]> = {};
    const surfaces = [
      ['graph', '.sugarcubes-cube-face'],
      ['wall', '.sugarcubes-workflow-masonry'],
    ] as const;
    for (const [surface, root] of surfaces) {
      if (surface === 'wall') await command(page, 'SugarCubes.ToggleMasonry');
      const captions = page
        .locator(root)
        .getByTestId('node-widget')
        .filter({ has: page.getByText(/^batch_size$/i) })
        .getByText(/^batch_size$/i);
      await expect(captions).toHaveCount(2);
      for (const [index, owner, other] of [
        [0, 'First', 'Second'],
        [1, 'Second', 'First'],
      ] as const) {
        await select(other);
        await captions.nth(index).click({ button: 'right' });
        await expect(
          entries.filter({ hasText: /^\s*Save Cube\b/ }),
          `the menu of ${owner} on the ${surface} has the Cube's own entry`,
        ).toBeVisible();
        expect(await selected(), `the menu on the ${surface} acts on ${owner}`).toEqual([owner]);
        opened[`${surface}: ${owner}`] = (await entries.allInnerTexts()).map((label) =>
          label.trim(),
        );
        await page.keyboard.press('Escape');
        await expect(entries).toHaveCount(0);
      }
    }
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ opened }),
    });
  },
);

test(
  'projected dimension menu swaps both native field values as one user action',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
    await command(page, 'SugarCubes.ToggleMasonry');
    const rows = page.locator('.sugarcubes-workflow-masonry').getByTestId('node-widget');
    const height = rows.filter({ has: page.getByText(/^height$/i) });
    const width = rows.filter({ has: page.getByText(/^width$/i) });
    await expect(height.locator('input')).toHaveValue('16');
    const originalWidth = await width.locator('input').inputValue();
    const scene = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js');
      interface Field {
        name: string;
        value: unknown;
      }
      interface Piece {
        id: string | number;
        widgets: Field[];
      }
      interface Owner extends Piece {
        subgraph: { id: string; _nodes: (Piece & { type: string })[] };
      }
      interface Tracker {
        undoQueue: unknown[];
        undo(): Promise<void>;
        checkState(): void;
      }
      interface Document {
        nodes: { id: string | number; widgets_values: unknown[] }[];
        definitions: {
          subgraphs: { id: string; nodes: { id: string | number; widgets_values: unknown[] }[] }[];
        };
        extra?: Record<string, unknown>;
      }
      const h = app as unknown as {
        graph: { _nodes: Owner[]; serialize(): Document };
        graphToPrompt(): Promise<{
          output: Record<string, { class_type: string; inputs: { width: number; height: number } }>;
        }>;
        loadGraphData(value: Document): Promise<void>;
        extensionManager: { workflow: { activeWorkflow: { changeTracker: Tracker } } };
      };
      const tracker = () => h.extensionManager.workflow.activeWorkflow.changeTracker;
      const get = (node: Piece, name: string) => node.widgets.find((w) => w.name === name)!.value;
      const read = async () => {
        const [cube] = h.graph._nodes;
        const image = cube.subgraph._nodes.find((n) => n.type === 'EmptyImage')!;
        const promoted = get(cube, 'input.width');
        const child = [get(image, 'width'), get(image, 'height')];
        const key = String(cube.id) + ':' + String(image.id);
        const entry = (await h.graphToPrompt()).output[key];
        if (entry?.class_type !== 'EmptyImage') throw Error('Missing targeted EmptyImage prompt');
        const document = h.graph.serialize();
        const owner = document.nodes.find((n) => String(n.id) === String(cube.id))!;
        const definition = document.definitions.subgraphs.find((d) => d.id === cube.subgraph.id)!;
        const row = definition.nodes.find((n) => String(n.id) === String(image.id))!;
        return {
          key,
          definition: cube.subgraph.id,
          promoted,
          child,
          prompt: [entry.inputs.width, entry.inputs.height],
          savedWidth: owner.widgets_values[0],
          savedChild: row.widgets_values.slice(0, 2),
          depth: tracker().undoQueue.length,
        };
      };
      tracker().checkState();
      return { read, tracker, h };
    });
    const before = await scene.evaluate((s) => s.read());

    // A click releases the native drag surface so the next click reaches the text input.
    const input = height.locator('input');
    const box = await input.boundingBox();
    if (!box) throw new Error('The height spinbox has no visible bounds');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(input).toBeFocused();
    await input.click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: /^Select all\b/ })).toBeEnabled();
    await page.getByRole('menuitem', { name: 'Swap width & height', exact: true }).click();
    await expect(width.locator('input')).toHaveValue('16');
    await expect(height.locator('input')).toHaveValue(originalWidth);
    const immediate = await scene.evaluate((s) => s.read());
    const settled = await scene.evaluate(async (s) => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      s.tracker().checkState();
      return s.read();
    });
    const saved = await scene.evaluate((s) => s.h.graph.serialize());
    const steps = settled.depth - before.depth;
    const undos = [];
    for (let i = 0; i < Math.min(steps, 2); i++) {
      await scene.evaluate(async (s) => {
        await s.tracker().undo();
      });
      undos.push(await scene.evaluate((s) => s.read()));
    }
    await scene.evaluate(async (s, document) => s.h.loadGraphData(document), saved);
    await waitForWorkflowRestore(page);
    await expect(width.locator('input')).toHaveValue('16');
    await expect(height.locator('input')).toHaveValue(originalWidth);
    const reopened = await scene.evaluate((s) => s.read());
    const forms = { before, immediate, settled, undos, reopened, steps };
    await observeInstalledBehavior(info, forms, {
      steps,
      effective: reopened.prompt,
      field: reopened.promoted,
    });
    expect(originalWidth).toBe('512');
    expect(before).toMatchObject({ child: [512, 16], promoted: 512, prompt: [512, 16] });
    for (const sample of [immediate, settled, reopened]) {
      expect(sample).toMatchObject({
        key: before.key,
        definition: before.definition,
        promoted: 16,
        prompt: [16, 512],
        savedWidth: 16,
      });
      expect(sample.child[1]).toBe(512);
      expect([16, 512]).toContain(sample.child[0]);
      expect(sample.savedChild).toEqual(sample.child);
    }
    expect(steps).toBe(1);
    expect(undos).toEqual([before]);
  },
);

test(
  'the expanded Cube keeps its own header and the native Fit View tooltip follows the pointer until leave',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Solid',
    );
    const cube = page.locator('.lg-node[data-sugarcube-node="true"]');
    await expect(cube.locator('.sugarcubes-cube-face__header')).toBeVisible();
    const nativeTitle = cube.getByTestId('node-title').first();
    await expect(nativeTitle).toBeAttached();
    await expect(nativeTitle).toBeHidden();
    const trigger = page.getByRole('button', { name: 'Fit View (.)', exact: true });
    await trigger.hover();
    const tooltip = nativeTooltip(page, 'Fit View (.)');
    await expect(tooltip).toBeVisible();
    await expect(tooltip.locator(NATIVE_TOOLTIP_TEXT).first()).toHaveText('Fit View (.)');
    await expect(tooltip).toHaveAttribute('data-sc-pointer-tooltip', '');
    const arrow = tooltip.locator(NATIVE_TOOLTIP_ARROW).first();
    await expect(arrow).toHaveCSS('display', 'none');
    const target = await trigger.boundingBox();
    if (!target) throw new Error('The hovered toolbar action has no visible bounds');
    const observed = await tooltip.evaluate(
      (tip, [target, textPart]) => {
        const text = tip.querySelector(textPart);
        if (!text) throw new Error('The native tooltip has no text element');
        const rect = tip.getBoundingClientRect();
        const style = getComputedStyle(text);
        return {
          text: text.textContent,
          width: rect.width,
          height: rect.height,
          offsetFromButtonCenter: [
            rect.left - (target.x + target.width / 2),
            rect.top - (target.y + target.height / 2),
          ],
          inViewport:
            rect.left >= 0 &&
            rect.top >= 0 &&
            rect.right <= innerWidth &&
            rect.bottom <= innerHeight,
          color: style.color,
          fill: style.backgroundColor,
          // A numeric variant such as tabular-nums cannot be serialized by the font shorthand.
          font: style.font || {
            family: style.fontFamily,
            size: style.fontSize,
            weight: style.fontWeight,
            lineHeight: style.lineHeight,
            numeric: style.fontVariantNumeric,
          },
          padding: style.padding,
          radius: style.borderRadius,
          pointerEvents: getComputedStyle(tip).pointerEvents,
        };
      },
      [target, NATIVE_TOOLTIP_TEXT] as const,
    );
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(observed),
      contentType: 'application/json',
    });
    expect(observed.inViewport).toBe(true);
    expect.soft(JSON.stringify(observed, null, 2)).toMatchSnapshot('fit-view-pointer-tooltip.json');
    await expectAppearance(tooltip, 'fit-view-pointer-tooltip');
    await page.mouse.move(0, 0);
    await expect(tooltip).toHaveCount(0);
  },
);

test('selecting a Cube changes the public labels of the same native command objects', async ({
  loaded: page,
}, info) => {
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  const actions = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    interface Command {
      id: string;
      label?: string;
      menubarLabel?: string;
    }
    const native = app as unknown as { extensionManager: { command: { commands: Command[] } } };
    const acquire = (id: string) =>
      native.extensionManager.command.commands.find((item) => item.id === id);
    const saved = [
      'Comfy.PublishSubgraph',
      'Comfy.Graph.ConvertToSubgraph',
      'Comfy.Graph.UnpackSubgraph',
    ].map((id) => {
      const command = acquire(id);
      if (!command) throw new Error('Native command lookup failed for ' + id);
      return command;
    });
    return () =>
      saved.map((command) => ({
        sameObject: acquire(command.id) === command,
        label: command.label,
        menu: command.menubarLabel,
      }));
  });
  const read = () => actions.evaluate((inspect) => inspect());
  const labels = (names: string[]) =>
    names.map((name) => ({ sameObject: true, label: name, menu: name }));
  const ordinary = labels(['Publish Subgraph', 'Convert to Subgraph', 'Unpack Subgraph']);
  const cube = labels([
    'Save Cube',
    'SugarCube cannot be converted',
    'SugarCube cannot be unpacked',
  ]);
  const before = await selectOnlyWorkflowNode(page, false);
  expect(before.observed, 'Native selection before checking ordinary command labels').toEqual(
    before.expected,
  );
  const initial = await read();
  expect.soft(initial, 'Both menu and command labels before selecting the Cube').toEqual(ordinary);
  const selection = await selectOnlyWorkflowNode(page, true);
  expect(selection.observed, 'Only the imported Cube belongs to the native selection').toEqual(
    selection.expected,
  );
  const active = await read();
  expect.soft(active, 'Original command objects after selecting the Cube').toEqual(cube);
  const after = await selectOnlyWorkflowNode(page, false);
  expect(after.observed, 'Clearing releases the native selection').toEqual(after.expected);
  const cleared = await read();
  await info.attach('measured-host-state', {
    body: JSON.stringify({ initial, active, cleared, selection: selection.observed }),
    contentType: 'application/json',
  });
  expect(cleared, 'Native labels after clearing the selection').toEqual(ordinary);
});

test('the selected Cube hides native toolbox commands and restores the same controls on release', async ({
  loaded: page,
}, info) => {
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await selectOnlyWorkflowNode(page, true);
  const toolbox = page.getByTestId('selection-toolbox');
  await expect(toolbox, 'Comfy mounts its native toolbox for a single Cube').toBeAttached();
  const state = await toolbox.evaluateHandle((root) => {
    const unpack = root.querySelector('i[class*="lucide--expand"]')?.closest('button');
    const configure = root.querySelector('i[class*="lucide--settings-2"]')?.closest('button');
    const icon = root.querySelector<HTMLElement>('i[class*="lucide--book-open"]');
    const save = icon?.closest('button');
    const visibility = (element: HTMLElement | null | undefined) =>
      element
        ? {
            hidden: element.hidden,
            display: element.style.display,
            priority: element.style.getPropertyPriority('display'),
            marked: element.getAttribute('data-sugarcubes-hidden-affordance'),
          }
        : null;
    return () => ({
      unpack: visibility(unpack),
      unpackTestId: unpack?.getAttribute('data-testid') ?? null,
      configure: visibility(configure),
      icon: visibility(icon),
      label: save?.getAttribute('aria-label') ?? null,
      compositeIcons: save?.querySelectorAll('[data-sugarcubes-save-cube-icon]').length ?? null,
    });
  });
  const read = () => state.evaluate((inspect) => inspect());
  await expect
    .configure({ soft: true })
    .poll(async () => (await read()).label, {
      message: 'SugarCubes adapts the mounted native Save button',
    })
    .toBe('Save Cube');
  const active = await read();
  await info.attach('measured-host-state', {
    body: JSON.stringify({ selected: active }),
    contentType: 'application/json',
  });
  const suppressed = { hidden: true, display: 'none', priority: 'important', marked: 'true' };
  // Comfy identifies the conversion button by test id until 1.61 draws it as a plain toolbox button.
  const unpackTestId = active.unpackTestId;
  expect
    .soft([null, 'convert-to-subgraph-button'], 'The unpack action is the host conversion button')
    .toContain(unpackTestId);
  expect
    .soft(active, 'Only the original Save icon and incompatible quick actions are hidden')
    .toEqual({
      unpack: suppressed,
      unpackTestId,
      configure: suppressed,
      icon: { ...suppressed, marked: null },
      label: 'Save Cube',
      compositeIcons: 1,
    });
  await selectOnlyWorkflowNode(page, false);
  await expect(toolbox, 'Comfy releases the native toolbox when the selection clears').toHaveCount(
    0,
  );
  const cleared = await read();
  await info.attach('measured-host-state', {
    body: JSON.stringify({ cleared }),
    contentType: 'application/json',
  });
  const restored = { hidden: false, display: '', priority: '', marked: null };
  expect(cleared, 'The detached native controls regain their original presentation').toEqual({
    unpack: restored,
    unpackTestId,
    configure: restored,
    icon: restored,
    label: 'Publish Subgraph',
    compositeIcons: 0,
  });
});

test('the installed Cube selection observer hides legacy menu actions and releases detached rows', async ({
  loaded: page,
}, info) => {
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await selectOnlyWorkflowNode(page, true);
  const fixture = await page.evaluateHandle(() => {
    const menu = document.createElement('ul');
    menu.className = 'p-contextmenu';
    const outside = document.createElement('ul');
    const rows = [
      ['icon-[lucide--shrink]'],
      ['icon-[lucide--expand]'],
      ['icon-[lucide--folder-plus]'],
      ['icon-[lucide--settings-2]'],
      ['icon-[lucide--info]'],
      ['pi', 'pi-info-circle'],
      ['icon-[lucide--settings-2]', 'sugarcubes-configure-cube-command'],
      ['pi', 'pi-search'],
      ['icon-[lucide--shrink]'],
    ].map((classes, index) => {
      const item = document.createElement('li');
      const icon = document.createElement('i');
      icon.classList.add(...classes);
      const label = document.createElement('span');
      label.textContent = 'Same localized label';
      item.append(label, icon);
      if (index === 0) item.style.setProperty('display', 'inline-flex', 'important');
      if (index === 1) item.hidden = true;
      (index === 8 ? outside : menu).append(item);
      return item;
    });
    const snapshot = () =>
      rows.map((row) => ({
        hidden: row.hidden,
        display: row.style.display,
        priority: row.style.getPropertyPriority('display'),
        marked: row.hasAttribute('data-sugarcubes-hidden-affordance'),
      }));
    const before = snapshot();
    document.body.append(menu, outside);
    return {
      before,
      snapshot,
      detach: () => {
        menu.remove();
        outside.remove();
      },
    };
  });
  const before = await fixture.evaluate((f) => f.before);
  const read = () => fixture.evaluate((f) => f.snapshot());
  try {
    await expect
      .configure({ soft: true })
      .poll(async () => (await read()).filter((row) => row.marked).length, {
        message: 'The selection observer processes the mounted legacy menu',
      })
      .toBe(6);
    const selected = await read();
    await info.attach('measured-host-state', {
      body: JSON.stringify({ before, selected }),
      contentType: 'application/json',
    });
    expect
      .soft(selected, 'Six historical icon forms hide only their enclosing PrimeVue rows')
      .toEqual([
        ...Array.from({ length: 6 }, () => ({
          hidden: true,
          display: 'none',
          priority: 'important',
          marked: true,
        })),
        ...before.slice(6),
      ]);
    await fixture.evaluate((f) => f.detach());
    await selectOnlyWorkflowNode(page, false);
    await expect
      .configure({ soft: true })
      .poll(async () => (await read()).some((row) => row.marked), {
        message: 'The selection observer releases detached menu rows',
      })
      .toBe(false);
    const cleared = await read();
    await info.attach('measured-host-state', {
      body: JSON.stringify({ cleared }),
      contentType: 'application/json',
    });
    expect(
      cleared,
      'Each original row regains its hidden flag and inline display priority after removal',
    ).toEqual(before);
  } finally {
    await fixture.evaluate((f) => f.detach());
    await fixture.dispose();
  }
});

test(
  'the mounted native toolbar tooltip follows its owner through relabeling and restoration',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const trigger = page.getByRole('button', { name: 'Fit View (.)', exact: true });
    await trigger.hover();
    const tip = nativeTooltip(page, 'Fit View (.)');
    await expect(tip).toBeVisible();
    // A PrimeVue tooltip carries its id; a Reka owner names the hidden copy inside its tooltip.
    const overlayId =
      (await tip.getAttribute('id')) ?? (await trigger.getAttribute('aria-describedby'));
    expect(overlayId, 'The mounted native overlay has an id').toBeTruthy();
    const measured = await trigger.evaluate(
      async (button, [id, textPart]) => {
        const moduleUrl =
          '/extensions/SugarCubes/comfyui/ui/affordance/PrimeVueTooltipPresentationAdapter.js';
        const {
          PrimeVueTooltipPresentationAdapter,
        }: typeof import('../../../frontend/comfyui/ui/affordance/PrimeVueTooltipPresentationAdapter.js') =
          await import(moduleUrl);
        if (!(button instanceof HTMLElement) || !id)
          throw new Error('Missing native tooltip owner or mounted overlay');
        const tooltip = document.getElementById(id);
        const text = (tooltip?.closest('[data-slot="tooltip-content"]') ?? tooltip)?.querySelector(
          textPart,
        );
        if (!text) throw new Error('The identified native tooltip has no text section');
        // PrimeVue's directive keeps its tooltip's id on the owner; a Reka owner names it.
        const mountedId = () =>
          Reflect.get(button, '$_ptooltipId') ?? button.getAttribute('aria-describedby');
        const target = new PrimeVueTooltipPresentationAdapter({ document, logger: console });
        const original = target.capture(button);
        const read = () => ({
          matchesMountedId: mountedId() === tooltip?.id,
          sameOverlay: document.getElementById(id) === tooltip,
          valueType: typeof Reflect.get(button, '$_ptooltipValue'),
          hasOriginalValue: Object.is(
            Reflect.get(button, '$_ptooltipValue'),
            original.tooltipValue,
          ),
          valueIsLabel: Reflect.get(button, '$_ptooltipValue') === 'Save Cube',
          ariaLabel: button.getAttribute('aria-label'),
          title: button.getAttribute('title'),
          text: text.textContent,
        });
        const before = read();
        let during;
        try {
          target.present(button, 'Save Cube');
          during = read();
        } finally {
          target.restore(button, original);
        }
        return { before, during, restored: read() };
      },
      [overlayId, NATIVE_TOOLTIP_TEXT] as const,
    );
    await info.attach('measured-host-state', {
      body: JSON.stringify(measured),
      contentType: 'application/json',
    });
    expect
      .soft(measured.before, 'Fit View owns the mounted directive before the action changes')
      .toMatchObject({ matchesMountedId: true, sameOverlay: true, text: 'Fit View (.)' });
    expect
      .soft(measured.during, 'Relabel the same mounted overlay and its lazy directive together')
      .toMatchObject({
        matchesMountedId: true,
        sameOverlay: true,
        // A host whose tooltip draws its text as it opens keeps no value on the owner.
        valueIsLabel: measured.before.valueType !== 'undefined',
        ariaLabel: 'Save Cube',
        title: null,
        text: 'Save Cube',
      });
    expect(
      measured.restored,
      'Restore the same native value, accessible attributes and string tooltip text',
    ).toEqual({
      ...measured.before,
      text: ['string', 'undefined'].includes(measured.before.valueType)
        ? measured.before.text
        : 'Save Cube',
    });
    await page.mouse.move(0, 0);
    await expect(
      page.locator('[role="tooltip"]').filter({ hasText: /Fit View|Save Cube/ }),
    ).toHaveCount(0);
  },
);

test(
  'the native graph menu receives every frame menu property and releases them when the frame closes',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await loadWorkflow(page);
    const canvas = page.locator('#graph-canvas');
    const sample = async (frame: boolean) => {
      await page.evaluate((enabled) => window.SugarCubes.setSubstituteFrame(enabled), frame);
      await canvas.click({ button: 'right', position: { x: 115, y: 340 } });
      const entry = page.getByText('Create Empty SugarCube', { exact: true });
      await expect(entry).toBeVisible();
      const observed = await entry.evaluate((element, roles) => {
        const root = element.closest(
          '.p-contextmenu,.p-tieredmenu,.p-menu,.litecontextmenu,[role="menu"][data-reka-menu-content]',
        );
        if (!root)
          throw new Error(
            'The native Cube authoring action is outside the supported menu roots: ' +
              element.parentElement?.outerHTML.slice(0, 500),
          );
        const css = getComputedStyle(root);
        const native: Record<string, string> = {};
        const intended: Record<string, string> = {};
        for (const family of ['contextmenu', 'tieredmenu', 'menu']) {
          for (const [slot, role] of Object.entries(roles)) {
            const key = '--p-' + family + '-' + slot;
            native[key] = css.getPropertyValue(key).trim();
            intended[key] = css.getPropertyValue('--sc-menu-' + role).trim();
          }
        }
        return { native, intended };
      }, nativeMenuRoles);
      await canvas.click({ position: { x: 45, y: 320 } });
      await expect(entry).toBeHidden();
      return observed;
    };
    const before = await sample(false);
    const framed = await sample(true);
    const restored = await sample(false);
    await info.attach('measured-host-state', {
      body: JSON.stringify({ before, framed, restored }),
      contentType: 'application/json',
    });
    expect(Object.keys(framed.native)).toHaveLength(48);
    const expected = Object.fromEntries(
      ['contextmenu', 'tieredmenu', 'menu'].flatMap((family) =>
        Object.entries(nativeMenuRoles).map(([slot, role]) => [
          '--p-' + family + '-' + slot,
          fluentDarkMenuValues[role],
        ]),
      ),
    );
    expect
      .soft(
        framed.native,
        'The dark Fluent frame preserves the original colors, spacing, radii and shadow of every native menu family',
      )
      .toEqual(expected);
    expect(
      Object.entries(framed.intended).filter(([, value]) => !value),
      'Every frame menu role resolves on the native menu',
    ).toEqual([]);
    expect
      .soft(
        framed.native,
        'Native menu colors, geometry and interaction states follow the frame menu roles',
      )
      .toEqual(framed.intended);
    expect(
      restored.native,
      'After frame release all native menu values match their original settings',
    ).toEqual(before.native);
  },
);
