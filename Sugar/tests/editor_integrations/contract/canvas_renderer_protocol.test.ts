/** @jest-environment node */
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
/** Prove the canvas renderer protocol is one closed schema shared by the page and every host. */
import { readFileSync } from 'node:fs';
import { expect, test } from '@jest/globals';
import { canvasRendererBindings } from '../../../scripts/integrations/generate-canvas-renderer-contract.js';
import {
  isCanvasRendererClientMessage,
  isCanvasRendererMessage,
  isCanvasRendererStateMessage,
} from '../../../integrations/shared/CanvasRendererValidation.generated.js';
import { HOST_PROTOCOLS } from '../../../integrations/contracts/HostDescription.js';

const SCHEMA = 'integrations/contracts/canvas-renderer.schema.json';
const envelope = {
  protocol: 'sugarcubes.canvas-renderer',
  version: 1,
  session: 'session-0123456789abcdef',
};
const software = { value: 'cpu', name: '' };
const card = { value: 'vulkan:10de:2b85', name: 'NVIDIA GeForce RTX 5090' };

test('generated language bindings and validators match the authoritative wire schema', async () => {
  const bindings = await canvasRendererBindings(readFileSync(SCHEMA, 'utf8'));
  expect(Object.keys(bindings).sort()).toEqual([
    'integrations/contracts/CanvasRendererProtocol.generated.rs',
    'integrations/contracts/CanvasRendererProtocol.generated.ts',
    'integrations/shared/CanvasRendererValidation.generated.ts',
  ]);
  for (const [file, source] of Object.entries(bindings))
    expect(readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).toBe(source);
});

test('a host declares the canvas renderer protocol by its schema name and fixed version', () => {
  expect(HOST_PROTOCOLS.canvasRenderer).toEqual({
    name: 'sugarcubes.canvas-renderer',
    version: 1,
  });
});

test('the closed wire contract admits the state a host sends and the two messages of a page', () => {
  const state = { ...envelope, type: 'state', revision: 0, active: 'cpu', fallback: '' };
  const valid = [
    { ...state, choices: [software] },
    {
      ...state,
      revision: 4,
      active: card.value,
      choices: [software, card],
    },
    { ...state, fallback: 'adapter_unavailable', choices: [software, card] },
    { ...envelope, type: 'watch' },
    { ...envelope, type: 'preference', value: 'default' },
    { ...envelope, type: 'preference', value: card.value },
  ];
  const invalid = [
    { ...state },
    { ...state, choices: [{ value: 'cpu' }] },
    { ...state, choices: [{ ...software, luid: 7 }] },
    { ...state, choices: Array.from({ length: 34 }, () => software) },
    { ...state, active: 'x'.repeat(65), choices: [software] },
    { ...state, revision: -1, choices: [software] },
    { ...state, pending: true, choices: [software] },
    { ...envelope, type: 'preference' },
    { ...envelope, type: 'preference', value: 7 },
    { ...envelope, type: 'preference', value: 'x'.repeat(65) },
    { ...envelope, type: 'preference', value: 'cpu', restart: true },
    { ...envelope, version: 2, type: 'watch' },
    { ...envelope, session: 'short', type: 'watch' },
  ];
  for (const value of valid) expect([value, isCanvasRendererMessage(value)]).toEqual([value, true]);
  for (const value of invalid)
    expect([value, isCanvasRendererMessage(value)]).toEqual([value, false]);
  expect(isCanvasRendererStateMessage(valid[0])).toBe(true);
  expect(isCanvasRendererStateMessage(valid[3])).toBe(false);
  // A page never sends the host's state.
  expect(isCanvasRendererClientMessage(valid[0])).toBe(false);
  expect(isCanvasRendererClientMessage(valid[4])).toBe(true);
});
