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
/** Pin how the node-definition owner reaches the running Comfy application. */
import { describe, expect, jest, test } from '@jest/globals';
import { comfyNodeDefinitionRegistry } from '../../../frontend/comfyui/ui/core/ComfyNodeDefinitionRegistry.js';

describe('comfyNodeDefinitionRegistry', () => {
  test('each method runs on the application that owns it with the arguments given', async () => {
    const receivers: unknown[] = [];
    const app = {
      registerNodeDef: jest.fn(function (this: unknown, _type: string, _definition: object) {
        receivers.push(this);
        return Promise.resolve('registered');
      }),
      updateVueAppNodeDefs: jest.fn(function (this: unknown, _definitions: object) {
        receivers.push(this);
      }),
    };
    const registry = comfyNodeDefinitionRegistry(app);
    const definition = { name: 'SugarCubes.Cube.a', category: 'SugarCubes' };

    await expect(registry.register?.('SugarCubes.Cube.a', definition)).resolves.toBeUndefined();
    await expect(registry.publish?.({ Ordinary: { name: 'Ordinary' } })).resolves.toBeUndefined();

    expect(app.registerNodeDef).toHaveBeenCalledWith('SugarCubes.Cube.a', definition);
    expect(app.updateVueAppNodeDefs).toHaveBeenCalledWith({ Ordinary: { name: 'Ordinary' } });
    expect(receivers).toEqual([app, app]);
  });

  test.each([
    ['an application with neither method', {}, []],
    ['a value that is no application', null, []],
    ['a member that is not callable', { registerNodeDef: true, updateVueAppNodeDefs: 1 }, []],
    ['registration alone', { registerNodeDef: () => undefined }, ['register']],
    ['publication alone', { updateVueAppNodeDefs: () => undefined }, ['publish']],
  ])('%s offers only what Comfy has', (_case, app, offered) => {
    expect(Object.keys(comfyNodeDefinitionRegistry(app))).toEqual(offered);
  });

  test('a failure inside Comfy reaches the caller unchanged', async () => {
    const failure = new Error('LiteGraph refused the type.');
    const registry = comfyNodeDefinitionRegistry({
      registerNodeDef: () => Promise.reject(failure),
    });
    await expect(registry.register?.('SugarCubes.Cube.a', {})).rejects.toBe(failure);
  });
});
