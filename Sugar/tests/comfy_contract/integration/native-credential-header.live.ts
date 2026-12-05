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

import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore, setting } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
test(
  'credentials on a native model card disable only the originating discovery header and restore it on cancel',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    await setting(page, 'SugarCubes.Models.EnhancedPicker', true);
    const ids = await page.evaluate(async () => {
      const base = '/extensions/SugarCubes/comfyui/ui/model_library/';
      const {
        ModelDiscoveryClient,
      }: typeof import('../../../frontend/comfyui/ui/model_library/ModelDiscoveryClient.js') =
        await import(base + 'ModelDiscoveryClient.js');
      const {
        CivitaiCredentialClient,
      }: typeof import('../../../frontend/comfyui/ui/model_library/CivitaiCredentialClient.js') =
        await import(base + 'CivitaiCredentialClient.js');
      const { app } = await import('/scripts/app.js');
      // Replace only the external provider response. The installed picker binds the real native cards.
      ModelDiscoveryClient.prototype.context = async (kind) => ({
        artifactKind: kind,
        familyId: null,
      });
      ModelDiscoveryClient.prototype.discover = async (kind) => ({
        artifactKind: kind,
        familyId: null,
        planId: 'a'.repeat(32),
        publicOnly: false,
        browseUrls: [],
        suggestions: [
          {
            identity: kind + ':' + 'c'.repeat(64),
            modelName: 'Protected upscaler',
            versionName: 'Original',
            creator: null,
            offers: [
              {
                providerId: 'civitai',
                providerName: 'CivitAI',
                modelId: '100',
                versionId: '200',
                modelPageUrl: 'https://civitai.com/models/100',
                fileName: 'contrast.pth',
                sizeBytes: 32,
                access: 'api_key_required',
                previewUrl: null,
              },
            ],
          },
        ],
      });
      ModelDiscoveryClient.prototype.release = async () => {};
      CivitaiCredentialClient.prototype.status = async () => ({
        configured: false,
        storageAvailable: true,
        storageReason: null,
      });
      const graph = app.graph as unknown as { clear(): void; add(n: unknown): void };
      graph.clear();
      return [0, 1].map((i) => {
        const n = window.LiteGraph!.createNode('UpscaleModelLoader')!;
        n.pos = [100 + 360 * i, 140];
        graph.add(n);
        return String(n.id);
      });
    });
    const cards = ids.map((id) => page.locator('.lg-node[data-node-id="' + id + '"]'));
    const find = cards[0]!.getByRole('button', { name: 'Find models' });
    const available = await find.waitFor().then(
      () => true,
      () => false,
    );
    if (!available) {
      const got = { find: false, cards: await page.locator('.lg-node').count() };
      await observeInstalledBehavior(
        info,
        { ...got, labels: await cards[0]!.allTextContents() },
        got,
      );
      expect(available, 'The native empty upscaler card exposes Find models').toBe(true);
      return;
    }
    await find.click();
    const dialog = page.locator('.sc-model-discovery-modal');
    await dialog.getByRole('checkbox').click();
    const measure = async () =>
      dialog.evaluate((root, other) => {
        const title = root.querySelector('.p-dialog-title'),
          header = title?.parentElement,
          own = header?.querySelector('button'),
          footer = root.querySelector('.p-dialog-footer');
        const adjacent = document.querySelector<HTMLElement>(
          '.lg-node[data-node-id="' + other + '"] .lg-node-header',
        );
        const canFocus = (el: HTMLElement | null | undefined) => {
          if (!el) return false;
          const old = el.getAttribute('tabindex');
          if (el.tabIndex < 0) el.tabIndex = 0;
          el.focus();
          const active = document.activeElement === el;
          if (old === null) el.removeAttribute('tabindex');
          else el.setAttribute('tabindex', old);
          return active;
        };
        return {
          header: header?.className,
          headerInert: header?.inert,
          footerInert: footer?.hasAttribute('inert'),
          own: canFocus(own),
          neighbor: canFocus(adjacent),
          credential: !!root.querySelector('input[type=password]'),
        };
      }, ids[1]!);
    const before = await measure();
    await dialog.evaluate((root) =>
      window.dispatchEvent(new CustomEvent('compatibility-discovery-header', { detail: root })),
    );
    await dialog.getByRole('button', { name: 'Add CivitAI key' }).click();
    const during = await measure();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    const after = await measure();
    const got = [before, during, after].map(
      ({ headerInert, footerInert, own, neighbor, credential }) => [
        headerInert,
        footerInert,
        own,
        neighbor,
        credential,
      ],
    );
    await observeInstalledBehavior(info, { ids, before, during, after }, got);
    expect(got).toEqual([
      [false, false, true, true, false],
      [true, true, false, true, true],
      [false, false, true, true, false],
    ]);
  },
);
