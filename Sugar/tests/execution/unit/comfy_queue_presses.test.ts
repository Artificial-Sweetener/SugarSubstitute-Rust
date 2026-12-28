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
/** Prove which presses of Run a stop ends and when a press that must be alone is made. */
import { ComfyQueuePresses } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyQueuePresses.js';

/** An app whose presses send until the test ends them. */
function fixture() {
  const made: number[] = [];
  const endings: (() => void)[] = [];
  const original = async (position: number): Promise<boolean> => {
    made.push(position);
    await new Promise<void>((resolve) => endings.push(resolve));
    return true;
  };
  const app: { queuePrompt(position: number): Promise<boolean> } = { queuePrompt: original };
  const presses = new ComfyQueuePresses(() => app);
  presses.install();
  return { app, presses, made, original, end: () => endings.shift()?.() };
}

test('a stop ends the presses made so far and holds the next one until they are through', async () => {
  const f = fixture();
  const first = f.app.queuePrompt(1);
  const before = f.presses.watch();
  expect(before()).toBe(false);
  f.presses.stop();
  expect(before()).toBe(true);
  // What the stopped press still hands over is stopped as well.
  expect(f.presses.watch()()).toBe(true);
  const second = f.app.queuePrompt(2);
  expect(f.made).toEqual([1]);
  f.end();
  await first;
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve));
  expect(f.made).toEqual([1, 2]);
  expect(f.presses.watch()()).toBe(false);
  f.end();
  await expect(second).resolves.toBe(true);
});

test('a second stop also ends a press that was still waiting for the first', async () => {
  const f = fixture();
  const first = f.app.queuePrompt(1);
  f.presses.stop();
  const second = f.app.queuePrompt(2);
  f.presses.stop();
  f.end();
  await expect(first).resolves.toBe(true);
  await expect(second).resolves.toBe(false);
  expect(f.made).toEqual([1]);
});

test('a press that must be alone waits for the others and is given up by a stop', async () => {
  const f = fixture();
  const running = f.app.queuePrompt(1);
  const alone = f.presses.alone(async (press) => await press());
  await Promise.resolve();
  expect(f.made).toEqual([1]);
  f.end();
  await running;
  await new Promise((resolve) => setTimeout(resolve));
  expect(f.made).toEqual([1, 0]);
  const given = f.presses.alone(async (press) => await press());
  f.presses.stop();
  f.end();
  await expect(alone).resolves.toBe('queued');
  await expect(given).resolves.toBe('cancelled');
  expect(f.made).toEqual([1, 0]);
});

test('a press on its own is unavailable while the app has no queue', async () => {
  const presses = new ComfyQueuePresses(() => ({}));
  const around = async (press: () => Promise<void>) => await press();
  await expect(presses.alone(around)).resolves.toBe('unavailable');
});

test('disposal gives the app its own queue back and leaves a later wrapper in place', () => {
  const f = fixture();
  f.presses.dispose();
  expect(f.app.queuePrompt).toBe(f.original);
  f.presses.install();
  const later = f.original.bind(null);
  f.app.queuePrompt = later;
  f.presses.dispose();
  expect(f.app.queuePrompt).toBe(later);
});
