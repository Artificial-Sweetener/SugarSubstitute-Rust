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
/** Prove the page reads each host's panel route as that host writes it, from the shared vectors. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { readFileSync } from 'node:fs';
import {
  panelNavigation,
  panelTransportPreference,
} from '../../../frontend/comfyui/ui/core/embedded/BrowserPanelTransport.js';
import { startEmbeddedPanel } from '../../../frontend/comfyui/ui/core/embedded/EmbeddedPanelHost.js';
import { EmbeddedPresentation } from '../../../frontend/comfyui/ui/core/embedded/EmbeddedPresentation.js';
import { HostDescriptionState } from '../../../frontend/comfyui/ui/core/embedded/HostDescriptionState.js';

interface HostRoute {
  name: string;
  host: string;
  session: string;
  query: string;
  transport: 'native' | 'automatic';
}
interface RefusedRoute {
  name: string;
  query: string;
  identity: boolean;
  transport: 'native' | 'automatic' | 'invalid';
}
interface Binding {
  name: string;
  route: 'native' | 'automatic' | 'erased' | 'invalid';
  bridge: 'current' | 'earlier-session' | 'another-host' | null;
  bound: 'native' | 'uxp' | null;
}
const vectors = JSON.parse(
  readFileSync('integrations/contracts/panel_route_vectors.json', 'utf8'),
) as {
  keys: { host: string; session: string; transport: string };
  hosts: HostRoute[];
  refused: RefusedRoute[];
  bindings: Binding[];
};
const { keys } = vectors;

/** Write a host's route as the vectors spell it, for one session. */
function routed(query: string, host: HostRoute, session = host.session): string {
  return `?${query.replaceAll('{host}', host.host).replaceAll('{session}', session)}`;
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
  Reflect.deleteProperty(window, 'sugarcubesPanelHost');
  Reflect.deleteProperty(window, 'uxpHost');
});

test.each(vectors.hosts)('the page reads the $name route as that host writes it', (host) => {
  const search = routed(host.query, host);
  expect(panelNavigation(search)).toEqual({ host: host.host, session: host.session });
  expect(panelTransportPreference(search)).toBe(host.transport);
  const written = new URLSearchParams(search);
  expect([...written.keys()]).toEqual(
    host.transport === 'native'
      ? [keys.host, keys.session, keys.transport]
      : [keys.host, keys.session],
  );
});

test.each(vectors.hosts.flatMap((host) => vectors.refused.map((route) => ({ host, route }))))(
  'a $host.name route with $route.name identifies no panel',
  ({ host, route }) => {
    const search = routed(route.query, host);
    expect(panelNavigation(search) !== null).toBe(route.identity);
    expect(panelTransportPreference(search)).toBe(route.transport);
    window.history.replaceState(null, '', `/${search}`);
    const native = jest.fn();
    const uxp = jest.fn();
    Reflect.set(window, 'uxpHost', { postMessage: uxp });
    Reflect.set(window, 'sugarcubesPanelHost', {
      host: host.host,
      session: host.session,
      send: native,
      subscribe: () => () => undefined,
    });
    const declared = new HostDescriptionState();
    expect(
      startEmbeddedPanel({
        window,
        host: declared,
        presentation: new EmbeddedPresentation(),
        connected: () => true,
        report: jest.fn(),
      }),
    ).toBeNull();
    expect(native).not.toHaveBeenCalled();
    expect(uxp).not.toHaveBeenCalled();
  },
);

test.each(vectors.hosts.flatMap((host) => vectors.bindings.map((binding) => ({ host, binding }))))(
  '$host.name, route kind $binding.route, $binding.name: the page binds $binding.bound',
  ({ host, binding }) => {
    const search = {
      native: `?${keys.host}=${host.host}&${keys.session}=${host.session}&${keys.transport}=native`,
      automatic: `?${keys.host}=${host.host}&${keys.session}=${host.session}`,
      erased: '',
      invalid: `?${keys.host}=${host.host}&${keys.session}=${host.session}&${keys.transport}=uxp`,
    }[binding.route];
    window.history.replaceState(null, '', `/${search}#workflow`);
    const native = jest.fn();
    const uxp = jest.fn();
    Reflect.set(window, 'uxpHost', { postMessage: uxp });
    if (binding.bridge)
      Reflect.set(window, 'sugarcubesPanelHost', {
        host: binding.bridge === 'another-host' ? `${host.host}.other` : host.host,
        session: binding.bridge === 'earlier-session' ? `${host.session}-0` : host.session,
        send: native,
        subscribe: () => () => undefined,
      });
    const panel = startEmbeddedPanel({
      window,
      host: new HostDescriptionState(),
      presentation: new EmbeddedPresentation(),
      connected: () => true,
      report: jest.fn(),
    });
    expect(panel !== null).toBe(binding.bound !== null);
    expect(native.mock.calls.length > 0).toBe(binding.bound === 'native');
    expect(uxp.mock.calls.length > 0).toBe(binding.bound === 'uxp');
    panel?.dispose();
  },
);
