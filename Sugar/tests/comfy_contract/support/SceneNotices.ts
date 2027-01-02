//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026 - 2027  Artificial Sweetener and contributors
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
/** Count every error surface the person sees, including one removed before the last job. */
import type { Page } from '@playwright/test';

export const sceneNotice = (page: Page) => page.getByRole('region', { name: 'Scene failures' });

/** Distinguish Comfy's native queue status from a visible second failure alert. */
export async function watchQueueBanners(page: Page) {
  const changes = await page.evaluateHandle(() => {
    const banners: { text: string; visible: boolean }[] = [];
    const bannerSelector = '[data-testid="queue-notification-banner"]';
    const sampleBanner = () => {
      const banner = document.querySelector(bannerSelector);
      if (!banner) return;
      const text = banner.textContent?.trim() ?? '';
      const visible = banner.getClientRects().length > 0;
      const last = banners.at(-1);
      if (last?.text !== text || last.visible !== visible) banners.push({ text, visible });
    };
    new MutationObserver((records) => {
      for (const record of records) {
        const target =
          record.target instanceof Element ? record.target : record.target.parentElement;
        if (target?.closest(bannerSelector)) return sampleBanner();
        for (const node of record.addedNodes)
          if (node instanceof Element && node.matches(bannerSelector)) return sampleBanner();
      }
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
    return banners;
  });
  return () => changes.evaluate((state) => state);
}

/** Observe both generations of native notifications and dialogs without changing their owners. */
export async function watchSceneNotices(page: Page) {
  const changes = await page.evaluateHandle(async () => {
    const { api } = await import('/scripts/api.js');
    const errors: string[] = [];
    const toasts: string[] = [];
    (api as unknown as EventTarget).addEventListener('execution_error', (event) => {
      errors.push((event as CustomEvent<{ prompt_id: string }>).detail.prompt_id);
    });
    const seen = new Set<Element>();
    const mounts = { notices: 0, overlays: 0, dialogs: 0, toasts: 0 };
    const selectors = {
      notices: '[role="region"][aria-label="Scene failures"]',
      overlays: '[data-testid="error-overlay"]',
      dialogs: '[role="dialog"], [role="alertdialog"], dialog[open]',
      toasts: '.p-toast-message, [data-testid="toast"]',
    };
    const matches = Object.entries(selectors) as [keyof typeof mounts, string][];
    const all = Object.values(selectors).join(',');
    const count = (element: Element) => {
      if (seen.has(element)) return;
      seen.add(element);
      for (const [type, selector] of matches)
        if (element.matches(selector)) {
          mounts[type]++;
          if (type === 'toasts') toasts.push(element.textContent?.trim() ?? '');
        }
    };
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (!(node instanceof Element)) continue;
          if (node.matches(all)) count(node);
          for (const child of node.querySelectorAll(all)) count(child);
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
    return { mounts, errors, toasts };
  });
  return () => changes.evaluate((state) => state);
}

export const quiet = { notices: 0, overlays: 0, dialogs: 0, toasts: 0 };
