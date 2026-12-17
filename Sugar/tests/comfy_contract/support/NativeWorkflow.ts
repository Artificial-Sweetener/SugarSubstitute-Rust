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
/** Install a deterministic native workflow and change preferences through the real host. */
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import type { Page } from '@playwright/test';

/**
 * Wait until Comfy has restored the initial workflow before replacing it in the editor. A busy
 * host restores late, after a reload as much as after the first load.
 */
export async function waitForWorkflowRestore(
  page: Page,
  timeout = OPERATION_HANG_GUARD_MS,
): Promise<void> {
  await page.waitForFunction(
    () => {
      const host = window as Window & { app?: { extensionManager?: { spinner?: boolean } } };
      return host.app?.extensionManager?.spinner === false;
    },
    undefined,
    { timeout },
  );
}

/** Place an authored Cube in a clean graph through SugarCubes' public import entry point. */
export async function importIntoBlank(page: Page, source: string): Promise<unknown> {
  return page.evaluate(async (source) => {
    const { app } = await import('/scripts/app.js');
    const host = app as typeof app & { loadGraphData(value: unknown): Promise<void> };
    await host.loadGraphData({
      version: 0.4,
      last_node_id: 0,
      last_link_id: 0,
      nodes: [],
      links: [],
      groups: [],
      config: {},
      extra: {},
    });
    return window.SugarCubes.importSugarScript(source);
  }, source);
}

/** Execute the same registered command the host menu and keyboard dispatch use. */
export async function command(page: Page, id: string): Promise<void> {
  await page.evaluate(async (id) => {
    const { app } = await import('/scripts/app.js');
    const host = app as typeof app & {
      extensionManager: { command: { execute(id: string): Promise<void> } };
    };
    await host.extensionManager.command.execute(id);
  }, id);
}

/** Apply a preference through ComfyUI's settings owner and wait for its write. */
export async function setting(page: Page, key: string, value: string | boolean): Promise<void> {
  const changed = await page.evaluate(
    async ({ key, value }) => {
      const { app } = await import('/scripts/app.js');
      const host = app as typeof app & {
        ui: {
          settings: {
            getSettingValue(key: string): unknown;
            setSettingValue(key: string, value: string | boolean): Promise<void>;
          };
        };
      };
      const changed = host.ui.settings.getSettingValue(key) !== value;
      await host.ui.settings.setSettingValue(key, value);
      return changed;
    },
    { key, value },
  );
  if (!changed) return;
  // Comfy's settings owner resolves before its write reaches the server, and a reload aborts a
  // write still in flight, so a changed preference counts as applied once the server returns it.
  await page.waitForFunction(
    async ({ key, value }) => {
      const { api } = await import('/scripts/api.js');
      const stored = await api.fetchApi(`/settings/${encodeURIComponent(key)}`);
      return stored.ok && (await stored.json()) === value;
    },
    { key, value },
    { timeout: OPERATION_HANG_GUARD_MS },
  );
}

/** Read the value ComfyUI's settings owner applies now, its default when none is stored. */
export async function appliedSetting(page: Page, key: string): Promise<unknown> {
  return page.evaluate(async (key) => {
    const { app } = await import('/scripts/app.js');
    const host = app as typeof app & {
      ui: { settings: { getSettingValue(key: string): unknown } };
    };
    return host.ui.settings.getSettingValue(key);
  }, key);
}

/** Load a saved workflow through ComfyUI's normal graph configuration lifecycle. */
export async function loadWorkflow(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as typeof app & { loadGraphData(data: unknown): Promise<void> };
    await host.loadGraphData({
      last_node_id: 1,
      last_link_id: 0,
      version: 0.4,
      nodes: [
        {
          id: 1,
          type: 'EmptyImage',
          title: 'Compatibility swatch',
          pos: [180, 140],
          size: [270, 140],
          flags: {},
          order: 0,
          mode: 0,
          inputs: [],
          outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
          properties: {},
          widgets_values: [32, 16, 1, 16711680],
        },
      ],
      links: [],
      groups: [],
      config: {},
      extra: { ds: { scale: 1, offset: [0, 0] } },
    });
  });
}

/** Saved workflow whose single native image link connects node 1 slot 0 to node 2 slot 0. */
export const LINKED_IMAGES_WORKFLOW = {
  version: 0.4,
  last_node_id: 2,
  last_link_id: 1,
  nodes: [
    {
      id: 1,
      type: 'EmptyImage',
      pos: [100, 100],
      size: [270, 140],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [1] }],
      properties: {},
      widgets_values: [32, 16, 1, 16711680],
    },
    {
      id: 2,
      type: 'ImageInvert',
      pos: [480, 160],
      size: [140, 80],
      flags: {},
      order: 1,
      mode: 0,
      inputs: [{ name: 'image', type: 'IMAGE', link: 1 }],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
      properties: {},
      widgets_values: [],
    },
  ],
  links: [[1, 1, 0, 2, 0, 'IMAGE']],
  groups: [],
  config: {},
  extra: {},
};

/** Change the real native selection and report the identities Comfy retained. */
export async function selectOnlyWorkflowNode(page: Page, selected: boolean) {
  return page.evaluate(async (selected) => {
    const { app } = await import('/scripts/app.js');
    interface GraphNode {
      id: number | string;
    }
    const host = app as unknown as {
      graph: { _nodes: GraphNode[] };
      canvas: {
        selectItems(items: GraphNode[]): void;
        deselectAll(): void;
        selectedItems: Set<GraphNode>;
      };
    };
    const nodes = host.graph._nodes;
    if (nodes.length !== 1)
      throw new Error('Expected only the imported Cube in the root graph, found ' + nodes.length);
    if (selected) host.canvas.selectItems(nodes);
    else host.canvas.deselectAll();
    const expected = selected ? [String(nodes[0]!.id)] : [];
    const observed = [...host.canvas.selectedItems].map((node) => String(node.id));
    return { expected, observed };
  }, selected);
}
