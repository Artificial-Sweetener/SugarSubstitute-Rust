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
/** Prove Comfy's page import of the spellchecker's worker entry subscribes nothing in the page. */
import { jest } from '@jest/globals';

test('extension discovery in the page leaves page messages untouched', async () => {
  const listen = jest.spyOn(window, 'addEventListener');
  const post = jest.spyOn(window, 'postMessage').mockImplementation(() => {});
  try {
    await import('../../../frontend/comfyui/ui/prompt_editor/spellcheck/SpellcheckWorker.js');
    expect(listen.mock.calls.filter(([type]) => type === 'message')).toHaveLength(0);
    window.dispatchEvent(
      new MessageEvent('message', { data: { id: 1, kind: 'check', words: [] } }),
    );
    expect(post).not.toHaveBeenCalled();
  } finally {
    listen.mockRestore();
    post.mockRestore();
  }
});

test('importing the entry again by new URLs still subscribes nothing in the page', async () => {
  const listen = jest.spyOn(window, 'addEventListener');
  try {
    const entry = '../../../frontend/comfyui/ui/prompt_editor/spellcheck/SpellcheckWorker.js';
    const first: unknown = await import(`${entry}?realm-retry=1`);
    const second: unknown = await import(`${entry}?realm-retry=2`);
    // Each URL is its own module record, so the entry's top level ran again.
    expect(second).not.toBe(first);
    expect(listen.mock.calls.filter(([type]) => type === 'message')).toHaveLength(0);
  } finally {
    listen.mockRestore();
  }
});
