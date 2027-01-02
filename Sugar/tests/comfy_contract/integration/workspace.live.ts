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
/** Exercise the production command registry, host layout and reversible workspace views. */
import { test, expect, expectAppearance } from '../support/LiveComfy.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import {
  appliedSetting,
  command,
  importIntoBlank,
  loadWorkflow,
  setting,
} from '../support/NativeWorkflow.js';

test(
  'masonry finder reads native prompt values and restores its query after reopening',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Studio',
    );
    await command(page, 'SugarCubes.ToggleMasonry');
    const masonry = page.locator('.sugarcubes-workflow-masonry');
    await expect(masonry.locator('.cm-content')).toContainText('sunlit garden');
    // The finder shortcut belongs to masonry once masonry owns the viewport, which SugarCubes
    // marks on the graph a moment after the cards are drawn.
    await expect(page.locator('[data-sugarcubes-masonry="true"]').first()).toBeAttached();
    const finder = page.getByLabel('Find in masonry');
    let phase = 'opening the finder';
    try {
      await page.keyboard.press('Control+f');
      await expect(finder).toBeVisible();
      phase = 'typing sunlit';
      await page.keyboard.insertText('sunlit');
      await expect(finder.getByRole('status')).toHaveText('1 of 1 matches');
      await expectAppearance(finder, 'masonry-finder-match');
      phase = 'closing the finder';
      await page.keyboard.press('Escape');
      await expect(finder).toBeHidden();
      phase = 'restoring the saved query';
      await page.keyboard.press('Control+f');
      await expect(finder.getByRole('status')).toHaveText('1 of 1 matches');
    } finally {
      const state = await page.evaluate(() => {
        const finder = document.querySelector('[aria-label="Find in masonry"]');
        const field = finder?.querySelector('[aria-label="Search masonry"]');
        const focus = [];
        let active = document.activeElement;
        while (active) {
          focus.push(
            [active.localName, active.getAttribute('role'), active.getAttribute('aria-label')]
              .filter(Boolean)
              .join(' / '),
          );
          active = active.shadowRoot?.activeElement ?? null;
        }
        return {
          mounted: !!finder,
          hidden: finder?.hasAttribute('hidden'),
          searchValue: field ? Reflect.get(field, 'value') : null,
          status: finder?.querySelector('[role="status"]')?.textContent,
          focus,
          promptContainsQuery: document
            .querySelector('.sugarcubes-workflow-masonry .cm-content')
            ?.textContent?.includes('sunlit'),
        };
      });
      await test.info().attach('measured-host-state', {
        body: JSON.stringify({ phase, ...state }),
        contentType: 'application/json',
      });
    }
  },
);

test(
  'settings search keeps its focus underline while hovered and honours reduced motion',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    // Comfy snapshots the OS preference at startup and can override even a later media change.
    const disable = 'Comfy.Appearance.DisableAnimations';
    const previous = await appliedSetting(page, disable);
    try {
      await setting(page, disable, false);
      await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
      await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
      await command(page, 'Comfy.ShowSettingsDialog');
      const search = page
        .locator('.sc-sw[data-mode="frame"]')
        .getByRole('searchbox', { name: 'Search settings' });
      await expect(search).toBeFocused();
      await search.hover();
      const measure = () =>
        search.evaluate((field) => {
          const s = getComputedStyle(field);
          return {
            image: s.backgroundImage,
            size: s.backgroundSize,
            position: s.backgroundPosition,
            hover: field.matches(':hover'),
            focused: field.matches(':focus'),
            transition: s.transitionProperty,
          };
        });
      const reduced = await measure();
      await search.blur();
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      const before = await measure();
      const middle = await search.evaluate((field) => {
        field.focus();
        const transition = field
          .getAnimations()
          .find((a) => a instanceof CSSTransition && a.transitionProperty === 'background-size');
        if (!transition) return null;
        transition.pause();
        transition.currentTime = Number(transition.effect!.getTiming().duration) / 2;
        const size = getComputedStyle(field).backgroundSize;
        transition.finish();
        return size;
      });
      const after = await measure();
      await page.mouse.move(10, 10);
      const away = await measure();
      const lit = (s: typeof after) =>
        s.focused &&
        s.image.includes('linear-gradient') &&
        s.size === '100% 2px' &&
        s.position === '50% 100%';
      const outcome = {
        reduced: lit(reduced) && reduced.transition === 'none',
        animated: middle !== null && middle !== before.size && middle !== after.size,
        hovered: after.hover && lit(after),
        retained: !away.hover && lit(away),
      };
      await observeInstalledBehavior(info, { reduced, before, middle, after, away }, outcome);
      expect(outcome).toEqual({ reduced: true, animated: true, hovered: true, retained: true });
    } finally {
      await setting(page, disable, previous === true);
    }
  },
);

test(
  'Substitute settings mounts inside the native dialog and releases it after search',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const focus = await page.evaluateHandle(() => {
      const changes: string[] = [];
      function describe(element: EventTarget | null): string {
        if (!(element instanceof Element)) return 'none';
        return [
          element.localName,
          element.getAttribute('role'),
          element.getAttribute('aria-label'),
          element.getAttribute('data-testid'),
          element.closest('[role="dialog"]')?.getAttribute('data-testid'),
        ]
          .filter(Boolean)
          .join(' / ');
      }
      const observe = (event: FocusEvent) => changes.push(describe(event.target));
      document.addEventListener('focusin', observe, true);
      return () => {
        document.removeEventListener('focusin', observe, true);
        return { activeElement: describe(document.activeElement), focusSequence: changes };
      };
    });
    await page
      .locator('header.sc-substitute-frame .sc-app-orb[aria-label="Application menu"]')
      .click();
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
    const dialog = page.getByTestId('settings-dialog');
    const workspace = dialog.locator('.sc-sw[data-mode="frame"]');
    const search = workspace.getByRole('searchbox', { name: 'Search settings' });
    await expect.soft(search).toBeFocused();
    const observedFocus = await focus.evaluate((finish) => finish());
    await focus.dispose();
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(observedFocus),
      contentType: 'application/json',
    });
    await expect(workspace.getByRole('navigation', { name: 'Settings pages' })).toBeVisible();
    await search.fill('compatibility fixture with no matching preference');
    await expect(workspace.getByText('No settings found')).toBeVisible();
    // Keep the reviewed hover position in the 1440 × 900 viewport independent of menu length.
    await page.mouse.move(200, 580);
    await expectAppearance(workspace, 'settings-search');
    await workspace.getByRole('button', { name: 'Close settings' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('#graph-canvas')).toBeVisible();
  },
);

test(
  'output canvas stays flush with the graph panel through a resize and releases the viewport',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const pane = page.locator('.sc-output-workspace-pane');
    const graph = page.locator('.graph-canvas-panel');
    const measurements = [];
    async function measure(viewport: number, state: string) {
      const bounds = await graph.evaluate((panel) => {
        const rect = panel.getBoundingClientRect();
        const allocation = document.querySelector('.sc-output-workspace-pane');
        const output = allocation?.getBoundingClientRect();
        const root = document.getElementById('graph-canvas-container');
        return {
          graph: [rect.x, rect.y, rect.width, rect.height].map(Math.round),
          output: output && [output.x, output.y, output.width, output.height].map(Math.round),
          chromeLayers: root && [...root.children].filter((child) => child.contains(panel)).length,
        };
      });
      const measurement = { viewport, state, ...bounds };
      await test.info().attach('measured-host-state', {
        body: JSON.stringify(measurement),
        contentType: 'application/json',
      });
      return measurement;
    }
    await setting(page, 'SugarCubes.OutputCanvas.Visible', false);
    await loadWorkflow(page);
    await expect(page.locator('.lg-node[data-node-id="1"]')).toContainText('Compatibility swatch');
    const graphLandmarks = await page.locator('#graph-canvas').evaluate((canvas) => {
      const layout = document.getElementById('graph-canvas-container');
      const pointer = canvas.closest('.graph-canvas-container');
      return {
        layoutElement: layout?.localName ?? null,
        // Newer hosts wrap the drawing surface in a drawing layer beside the chrome layer.
        canvasInContainer:
          !!layout &&
          (canvas.parentElement === layout || canvas.parentElement?.parentElement === layout),
        pointerAncestor: pointer?.localName ?? null,
      };
    });
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(graphLandmarks),
      contentType: 'application/json',
    });
    expect
      .soft(graphLandmarks, 'Native graph containment for workspace CSS and pointer events')
      .toEqual({
        layoutElement: 'div',
        canvasInContainer: true,
        pointerAncestor: 'div',
      });
    await expect(pane).toBeAttached();
    await expect(pane).toHaveAttribute('hidden', '');
    await command(page, 'SugarCubes.ToggleOutputCanvas');
    await expect(pane).toBeVisible();
    await expect(
      pane.locator('.sc-output-announcement[role="status"]'),
      'The output canvas must finish mounting its accessible announcement region before visual comparison',
    ).toBeAttached();
    for (const width of [1440, 1190]) {
      await page.setViewportSize({ width, height: 900 });
      await expect
        .poll(
          async () => {
            const panelBox = await graph.boundingBox();
            const paneBox = await pane.boundingBox();
            if (!panelBox || !paneBox) return null;
            return Math.round(paneBox.x - panelBox.x - panelBox.width);
          },
          { message: 'Output pane must start at the graph panel right edge in CSS pixels' },
        )
        .toBe(0);
      if (width === 1190) await expectAppearance(pane, 'output-pane');
      measurements.push(await measure(width, 'open'));
    }
    await command(page, 'SugarCubes.ToggleOutputCanvas');
    await expect(pane).toBeHidden();
    await expect(graph).toBeVisible();
    measurements.push(await measure(1190, 'closed'));
    expect(JSON.stringify(measurements, null, 2)).toMatchSnapshot('output-workspace-layout.json');
  },
);

test(
  'masonry opens under Nodes 2.0 and restores the graph view when closed',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & {
        ui: { settings: { setSettingValue(key: string, value: boolean): Promise<void> } };
      };
      await host.ui.settings.setSettingValue('Comfy.VueNodes.Enabled', true);
    });
    const masonry = page.locator('.sugarcubes-workflow-masonry');
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(masonry).toBeVisible();
    await setting(page, 'Comfy.RightSidePanel.ShowErrorsTab', true);
    await page.evaluate(() => {
      const errors = Reflect.get(
        document.querySelector('#vue-app')!,
        '__vue_app__',
      ).config.globalProperties.$pinia._s.get('executionError');
      const failure = {
        prompt_id: 'job-751',
        node_id: '1',
        node_type: 'CheckpointLoaderSimple',
        exception_type: 'RuntimeError',
        exception_message: 'HostBuffer.truncate <b>failed</b>',
        traceback: ['read_file_slice', 'unregister_inactive_pins'],
        executed: [],
        current_inputs: {},
        current_outputs: {},
      };
      if (typeof errors.showErrorOverlayIfViewed === 'function') {
        const id = errors.viewedDiagnostics.rootGraphId;
        errors.recordExecutionError(id, failure);
        errors.showErrorOverlayIfViewed(id);
      } else {
        if (typeof errors.recordExecutionError === 'function') errors.recordExecutionError(failure);
        else errors.lastExecutionError = failure;
        errors.showErrorOverlay();
      }
    });
    await page.getByTestId('error-overlay-see-errors').click();
    const details = page.locator('.sugarcubes-confirm-dialog');
    await expect(details).toContainText('job-751');
    await expect(details).toContainText('HostBuffer.truncate <b>failed</b>');
    await expect(details).toContainText('read_file_slice');
    await expect(details).toContainText('unregister_inactive_pins');
    await expect(details.locator('b')).toHaveCount(0);
    const errorText = await details.innerText();
    const markup = await details.locator('b').count();
    await details.getByRole('button', { name: 'Close', exact: true }).last().click();
    await expect(details).toBeHidden();
    await expect(masonry).toBeVisible();
    const retained = await masonry.isVisible();
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(masonry).toBeHidden();
    await expect(page.locator('#graph-canvas')).toBeVisible();
    await test.info().attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        errorText,
        markup,
        retained,
        closed: await masonry.isHidden(),
        graph: await page.locator('#graph-canvas').isVisible(),
      }),
    });
  },
);

test(
  'closing projected masonry keeps the native graph card moving with its saved node',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await loadWorkflow(page);
    const graph = page.locator('.lg-node[data-node-id="1"]');
    const masonry = page.locator('.sugarcubes-workflow-masonry');
    const positions = [];
    for (let visit = 0; visit < 2; visit++) {
      await command(page, 'SugarCubes.ToggleMasonry');
      await expect(
        masonry.getByTestId('node-widget').first(),
        'The loose node mounts its projected controls',
      ).toBeVisible();
      const projected = masonry.locator('.lg-node[data-presentation-node-id="1"]');
      await expect(projected).toBeVisible();
      const identities = await projected.evaluate((card) => ({
        presentation: card.getAttribute('data-presentation-node-id'),
        graph: card.getAttribute('data-node-id'),
        nativeWidgetGrids: card.querySelectorAll('[data-widgets-grid-node-id]').length,
      }));
      await test.info().attach('native-layout-identity-' + visit, {
        body: JSON.stringify({ visit, identities }),
        contentType: 'application/json',
      });
      expect(identities).toEqual({ presentation: '1', graph: null, nativeWidgetGrids: 0 });
      await command(page, 'SugarCubes.ToggleMasonry');
      await expect(masonry).toBeHidden();
      const header = graph.getByTestId('node-header-1');
      await expect(header).toBeVisible();
      const measure = async () => {
        const rendered = await header.boundingBox();
        if (!rendered) throw new Error('The graph node header lost its layout');
        const native = await page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const host = app as unknown as {
            graph: { serialize(): { nodes: { id: number; pos: ArrayLike<number> }[] } };
            canvas: { ds: { scale: number } };
          };
          const node = host.graph.serialize().nodes.find((entry) => entry.id === 1);
          if (!node) throw new Error('Graph serialization omitted native node 1');
          return { x: Number(node.pos[0]), y: Number(node.pos[1]), zoom: host.canvas.ds.scale };
        });
        return { x: rendered.x, y: rendered.y, native };
      };
      const before = await measure();
      const headerBox = await header.boundingBox();
      if (!headerBox) throw new Error('Cannot drag the restored graph header');
      const start = { x: headerBox.x + headerBox.width / 2, y: headerBox.y + headerBox.height / 2 };
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 48, start.y + 32, { steps: 10 });
      await page.mouse.up();
      await expect
        .poll(async () => (await measure()).native.x - before.native.x, {
          message: 'Dragging the restored header moves its serialized graph node',
        })
        .toBeGreaterThan(10);
      const after = await measure();
      positions.push({ visit, identities, before, after });
      await test.info().attach('native-layout-visit-' + visit, {
        body: JSON.stringify({ before, after }),
        contentType: 'application/json',
      });
      expect(after.native.y - before.native.y).toBeGreaterThan(5);
      for (const axis of ['x', 'y'] as const) {
        const expected = (after.native[axis] - before.native[axis]) * before.native.zoom;
        expect(
          Math.abs(after[axis] - before[axis] - expected),
          'Rendered and serialized ' + axis + ' displacement agree within one CSS pixel',
        ).toBeLessThanOrEqual(1);
      }
    }
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(positions),
      contentType: 'application/json',
    });
  },
);

test(
  'Substitute console opens within the frame and releases its dock on close',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    await command(page, 'SugarCubes.ToggleConsole');
    await expect(page.locator('.sc-console__output')).toBeVisible();
    const header = page.locator('.sc-console__header');
    const icons = await header.locator('[data-sc-fluent-icon]').evaluateAll(async (elements) =>
      Promise.all(
        elements.map(async (icon) => {
          const mask = getComputedStyle(icon).maskImage;
          const url = /^url\(["']?(.*?)["']?\)$/.exec(mask)?.[1];
          const image = new Image();
          let decoded: boolean | string = false;
          if (url) {
            image.src = url;
            try {
              await image.decode();
              decoded = true;
            } catch (error: unknown) {
              decoded = error instanceof Error ? error.message : String(error);
            }
          }
          const { width, height } = icon.getBoundingClientRect();
          return {
            button: icon.closest('button')?.getAttribute('aria-label'),
            asset: url && new URL(url, document.baseURI).pathname.split('/').slice(-2).join('/'),
            width,
            height,
            decoded,
          };
        }),
      ),
    );
    await test.info().attach('measured-host-state', {
      body: JSON.stringify({ consoleIcons: icons }),
      contentType: 'application/json',
    });
    expect.soft(icons, 'The mounted console buttons paint both 16-unit Fluent icon masks').toEqual([
      { button: 'Copy all output', asset: 'action/copy.svg', width: 16, height: 16, decoded: true },
      { button: 'Clear output', asset: 'action/broom.svg', width: 16, height: 16, decoded: true },
    ]);
    await expectAppearance(header, 'console-header');
    await command(page, 'SugarCubes.ToggleConsole');
    await expect(page.locator('.sc-console')).toBeHidden();
  },
);

test(
  'native dialog elements preserve confirmation appearance, text, focus and cancellation',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await loadWorkflow(page);
    await expect(page.locator('.lg-node[data-node-id="1"]')).toBeVisible();
    const state = await page.evaluateHandle(async () => {
      const url = '/extensions/SugarCubes/comfyui/ui/dialogs/ConfirmDialog.js';
      const {
        ConfirmDialog,
      }: typeof import('../../../frontend/comfyui/ui/dialogs/ConfirmDialog.js') = await import(url);
      const modal = new ConfirmDialog({
        adapter: { getDocument: () => document, getWindow: () => window },
      });
      const options = {
        title: 'Replace Cube',
        message: ['A saved Cube already exists.', 'Replace the saved copy?'],
        confirmLabel: 'Replace',
        cancelLabel: 'Keep copy',
      };
      const trigger = document.createElement('button');
      trigger.textContent = 'Open compatibility confirmation';
      Object.assign(trigger.style, {
        position: 'fixed',
        left: '8px',
        top: '8px',
        zIndex: '2147483647',
      });
      const state = { outcome: Promise.resolve(false), focusedOnOpen: false };
      trigger.onclick = () => {
        state.outcome = modal.open(options);
        state.focusedOnOpen = document.activeElement === modal.elements.confirmButton;
      };
      document.body.append(trigger);
      return state;
    });
    const trigger = page.getByRole('button', { name: 'Open compatibility confirmation' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: 'Replace Cube' });
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.locator('.sugarcubes-confirm__message p')).toHaveText([
      'A saved Cube already exists.',
      'Replace the saved copy?',
    ]);
    const confirm = dialog.getByRole('button', { name: 'Replace', exact: true });
    expect.soft(await state.evaluate(({ focusedOnOpen }) => focusedOnOpen)).toBe(true);
    await expect.soft(confirm).toBeFocused();
    await expect(dialog.getByRole('button', { name: 'Keep copy' })).toBeVisible();
    expect(await confirm.evaluate((button) => button.matches(':focus-visible'))).toBe(false);
    await expectAppearance(dialog, 'native-confirm-dialog');
    const parts = await dialog.evaluate((root) => {
      const bounds = root.getBoundingClientRect();
      return ['header', 'title', 'content', 'footer'].map((part) => {
        const element = root.querySelector('.p-dialog-' + part);
        if (!element) return { part, mounted: false };
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          part,
          tag: element.localName,
          parent: element.parentElement === root ? 'dialog' : element.parentElement?.className,
          box: [rect.x - bounds.x, rect.y - bounds.y, rect.width, rect.height].map(Math.round),
          padding: style.padding,
          fontSize: style.fontSize,
          lineHeight: style.lineHeight,
        };
      });
    });
    await test.info().attach('measured-host-state', {
      body: JSON.stringify(parts),
      contentType: 'application/json',
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(await state.evaluate(({ outcome }) => outcome)).toBe(false);
    await expect(trigger).toBeFocused();
    await trigger.press('Enter');
    await expect(confirm).toBeFocused();
    expect(await confirm.evaluate((button) => button.matches(':focus-visible'))).toBe(true);
    await expectAppearance(dialog, 'native-confirm-dialog-keyboard');
    await confirm.click();
    expect(await state.evaluate(({ outcome }) => outcome)).toBe(true);
    await expect(dialog).toBeHidden();
    await state.dispose();
    expect(JSON.stringify(parts, null, 2)).toMatchSnapshot('confirmation-dialog-parts.json');
  },
);

test(
  'the open form keeps its input and buttons across all five appearance styles',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    await setting(page, 'SugarCubes.Appearance.PhotoProPalette', 'medium-gray');
    const pending = await page.evaluateHandle(async () => {
      const url = '/extensions/SugarCubes/comfyui/ui/dialogs/FormModal.js';
      const { FormModal }: typeof import('../../../frontend/comfyui/ui/dialogs/FormModal.js') =
        await import(url);
      const form = new FormModal({
        adapter: { getDocument: () => document, getWindow: () => window },
      });
      return {
        result: form.open({
          title: 'Name the preset',
          fields: [{ key: 'name', label: 'Preset name', required: true }],
          confirmLabel: 'Save preset',
          cancelLabel: 'Cancel',
        }),
      };
    });
    const dialog = page.getByRole('dialog', { name: 'Name the preset' });
    const input = dialog.getByRole('textbox');
    const save = dialog.getByRole('button', { name: 'Save preset' });
    const retained = await input.elementHandle();
    await save.click();
    await expect(
      dialog.getByText('Preset name is required.', { exact: true }).first(),
    ).toBeVisible();
    await input.fill('Portrait');
    await page.mouse.move(0, 0);
    try {
      for (const style of ['comfy', 'fluent', 'spectrum', 'photopro', 'gimp'] as const) {
        await setting(page, 'SugarCubes.Appearance.VisualStyle', style);
        await expect(page.locator('.sugarcubes-modal-overlay:visible')).toHaveAttribute(
          'data-sc-modal-appearance',
          style === 'comfy' ? 'fluent' : style,
        );
        await expect(input).toHaveValue('Portrait');
        expect(await input.evaluate((current, original) => current === original, retained)).toBe(
          true,
        );
        const controls = await dialog.evaluate(async (element) => {
          await document.fonts.ready;
          await Promise.all(
            element
              .getAnimations({ subtree: true })
              .filter((animation) => animation instanceof CSSTransition)
              .map((animation) => animation.finished.catch(() => undefined)),
          );
          const box = element.getBoundingClientRect();
          return [...element.querySelectorAll('input,button')].map((control) => {
            const css = getComputedStyle(control);
            const rect = control.getBoundingClientRect();
            return {
              name:
                control.getAttribute('aria-label') ||
                control.textContent?.trim() ||
                control.tagName,
              classes: [...control.classList].sort(),
              box: [rect.x - box.x, rect.y - box.y, rect.width, rect.height].map(Math.round),
              color: css.color,
              background: css.backgroundColor,
              border: css.border,
              radius: css.borderRadius,
              font: [css.fontFamily, css.fontSize, css.fontWeight],
              padding: css.padding,
            };
          });
        });
        await test.info().attach('measured-host-state', {
          body: JSON.stringify({ style, controls }),
          contentType: 'application/json',
        });
        expect
          .soft(JSON.stringify(controls, null, 2))
          .toMatchSnapshot('form-controls-' + style + '.json');
        await expectAppearance(dialog, 'preset-form-' + style);
      }
      await save.click();
      expect(await pending.evaluate(({ result }) => result)).toEqual({ name: 'Portrait' });
      await expect(dialog).toBeHidden();
    } finally {
      await pending.dispose();
      await retained.dispose();
    }
  },
);
