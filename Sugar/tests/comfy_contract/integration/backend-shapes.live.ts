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
/** Inventory every route and node the installed pack actually registered in Comfy's server. */
import { test, expect } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import { readFile } from 'node:fs/promises';

test('all contributed routes, node schemas and consumed backend members survive host startup', async ({
  request,
}) => {
  const response = await request.get('/sugar-test-host/facts');
  await expect(response).toBeOK();
  const facts: unknown = await response.json();
  if (
    !isRecord(facts) ||
    !Array.isArray(facts.routes) ||
    !isRecord(facts.nodeDefinitions) ||
    !isRecord(facts.members)
  )
    throw new Error('Test host did not report its running registration tables');
  expect.soft(facts.routes).toContain('POST /sugarcubes/v2/executions/queue');
  expect.soft(facts.nodeDefinitions).toHaveProperty(['SugarCubes.CubeOutput']);
  const wireSchemas: Record<string, unknown> = {};
  for (const name of Object.keys(facts.nodeDefinitions).sort()) {
    const response = await request.get('/object_info/' + encodeURIComponent(name));
    await expect(response).toBeOK();
    const body: unknown = await response.json();
    const definition = isRecord(body) ? body[name] : null;
    if (!isRecord(definition)) throw new Error('Comfy omitted the registered schema for ' + name);
    wireSchemas[name] = {
      inputs: definition.input,
      order: definition.input_order,
      outputs: definition.output,
      names: definition.output_name,
      lists: definition.output_is_list,
      outputNode: definition.output_node,
      category: definition.category,
      display: definition.display_name,
    };
  }
  // Bind each member to the object its SugarCubes consumer actually calls.
  const inventory = JSON.parse(
    await readFile(new URL('../support/host-dependencies.json', import.meta.url), 'utf8'),
  ) as Record<string, string[]>;
  const directoryGetters = Object.values(inventory)
    .flat()
    .filter((entry) => entry.startsWith('host directory getter '))
    .map((entry) => entry.slice('host directory getter '.length));
  const membersOf = (kind: string) =>
    [
      ...new Set(
        Object.values(inventory)
          .flat()
          .filter((entry) => entry.startsWith(kind + ' '))
          .map((entry) => entry.slice(kind.length + 1)),
      ),
    ].sort();
  const consumed: Record<string, string[]> = {
    execution: ['SENSITIVE_EXTRA_DATA_KEYS', 'validate_prompt'],
    server: [
      ...new Set([
        'add_on_prompt_handler',
        'instance',
        'node_replace_manager',
        'number',
        'queue_updated',
        'start_multi_address',
        ...membersOf('host server resource'),
      ]),
    ].sort(),
    userFiles: membersOf('host user file operation'),
    queue: [
      'delete_history_item',
      'delete_queue_item',
      'get_current_queue',
      'get_history',
      'mutex',
      'put',
      'queue',
      'server',
    ],
    replacements: ['apply_replacements'],
    folder_paths: [
      'annotated_filepath',
      'base_path',
      'filename_list_cache',
      'folder_names_and_paths',
      'get_filename_list',
      'get_folder_paths',
      'get_full_path',
      'get_save_image_path',
      ...new Set(directoryGetters),
      'models_dir',
    ].sort(),
  };
  const members: Record<string, Record<string, string>> = {};
  for (const [target, required] of Object.entries(consumed)) {
    const measured = facts.members[target];
    if (!isRecord(measured)) throw new Error('Invalid host member table for ' + target);
    const kinds: Record<string, string> = {};
    for (const member of required) {
      if (!Object.hasOwn(measured, member)) continue;
      const kind = measured[member];
      if (typeof kind !== 'string') throw new Error('Invalid kind for ' + target + '.' + member);
      kinds[member] = kind;
    }
    members[target] = kinds;
  }
  const snapshot = {
    routes: facts.routes,
    nodes: Object.fromEntries(Object.entries(facts.nodeDefinitions).sort()),
    wireSchemas,
    members,
  };
  expect(JSON.stringify(snapshot, null, 2)).toMatchSnapshot('backend-contract.json');
});

test('export and spatial analysis agree on legacy and current native image node schemas', async ({
  request,
}) => {
  const response = await request.get('/sugar-test-host/image-schema-consumers');
  await expect(response).toBeOK();
  const observed: unknown = await response.json();
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed, null, 2),
    contentType: 'application/json',
  });
  for (const [name, minimum] of [
    ['ImageScale', 0],
    ['ImageCrop', 1],
  ] as const) {
    expect.soft(observed).toMatchObject({
      [name]: {
        export: {
          name,
          outputs: ['IMAGE'],
          image: 'IMAGE',
          width: ['INT', { default: 512, min: minimum, max: 16384, step: 1 }],
        },
        spatial: {
          image: 'IMAGE',
          width: 'INT',
          outputs: ['IMAGE'],
          bounds: [1, 16384, 1],
          fixedFrame: name === 'ImageScale',
          outputNode: false,
        },
      },
    });
  }
});
