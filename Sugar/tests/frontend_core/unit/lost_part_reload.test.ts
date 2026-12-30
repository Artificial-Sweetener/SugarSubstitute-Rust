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
/** Prove a page that lost parts of itself is loaded again once ComfyUI is back, and only then. */
import { expect, test } from '@jest/globals';
import {
  backendWatchers,
  HostBackendLink,
} from '../../../frontend/comfyui/ui/core/backend/HostBackendLink.js';
import { LostPartReload } from '../../../frontend/comfyui/ui/core/backend/LostPartReload.js';
import { onComfyPartLost } from '../../../frontend/comfyui/ui/core/ComfyPageParts.js';

const SESSION = 'session-0123456789abcdef';

/** A page in a host that offers to load it again while its ComfyUI runs. */
function page(capabilities = { reload: true, restart: true }) {
  const events = new EventTarget();
  const parts = new LostPartReload();
  onComfyPartLost(events, () => parts.lost());
  const heard: string[] = [];
  let receive: (value: unknown) => void = () => undefined;
  const reloads: unknown[] = [];
  new HostBackendLink(
    {
      session: SESSION,
      send: (message) => {
        if (message.type === 'reload') reloads.push(message.revision);
      },
      subscribe: (listener) => {
        receive = listener;
        return () => undefined;
      },
    },
    backendWatchers({ state: ({ status }) => void heard.push(status) }, parts),
    (error) => {
      throw error;
    },
    capabilities,
  ).start();
  return {
    heard,
    reloads,
    host: (revision: number, status: string) =>
      receive({
        protocol: 'sugarcubes.backend',
        version: 1,
        session: SESSION,
        type: 'state',
        revision,
        status,
      }),
    losesPart: () => events.dispatchEvent(new Event('vite:preloadError')),
    connection: (connected: boolean) => parts.connection(connected),
  };
}

test('a part lost while ComfyUI restarts brings one new page once both are back', () => {
  const p = page();
  p.host(1, 'running');
  p.connection(false);
  p.host(2, 'stopped');
  p.losesPart();
  p.losesPart();
  p.connection(true);
  expect(p.reloads).toEqual([]);
  p.host(3, 'running');
  expect(p.reloads).toEqual([3]);
  p.connection(false);
  p.connection(true);
  expect(p.reloads).toEqual([3]);
  expect(p.heard).toEqual(['running', 'stopped', 'running']);
});

test('a part lost while only the connection was cut is made good when it returns', () => {
  const p = page();
  p.host(1, 'running');
  p.connection(false);
  p.losesPart();
  expect(p.reloads).toEqual([]);
  p.connection(true);
  expect(p.reloads).toEqual([1]);
});

test('a page older than the ComfyUI it came back to is replaced when it misses a part', () => {
  const p = page();
  p.connection(false);
  p.connection(true);
  p.host(1, 'running');
  expect(p.reloads).toEqual([]);
  p.losesPart();
  expect(p.reloads).toEqual([1]);
});

test('a part missing from a page that never lost its connection asks for no other page', () => {
  const p = page();
  p.host(1, 'running');
  p.losesPart();
  p.host(2, 'running');
  expect(p.reloads).toEqual([]);
});

test('an outage without a lost part, or a host that offers no reload, changes nothing', () => {
  const whole = page();
  whole.host(1, 'running');
  whole.connection(false);
  whole.connection(true);
  expect(whole.reloads).toEqual([]);

  const plain = page({ reload: false, restart: false });
  plain.host(1, 'running');
  plain.connection(false);
  plain.losesPart();
  plain.connection(true);
  expect(plain.reloads).toEqual([]);
});
