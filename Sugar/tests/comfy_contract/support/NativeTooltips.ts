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
/** Read a native tooltip as drawn, whether the host draws it with PrimeVue or with Reka. */
import type { Locator, Page } from '@playwright/test';

export const NATIVE_TOOLTIP_TEXT =
  '[data-pc-section="text"], .p-tooltip-text, [data-testid="tooltip-text"]';
export const NATIVE_TOOLTIP_ARROW = '.p-tooltip-arrow, span:has(> svg)';

/** The drawn box of the native tooltip showing `text`. */
export function nativeTooltip(page: Page, text: string): Locator {
  return page.locator('.p-tooltip, [data-slot="tooltip-content"]').filter({ hasText: text });
}
