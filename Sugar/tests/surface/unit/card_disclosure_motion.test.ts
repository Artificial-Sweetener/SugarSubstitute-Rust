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
/** Prove clipped disclosure, interruption, native-state timing, and reduced-motion cleanup. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { CardDisclosureMotion } from '../../../frontend/comfyui/ui/surface/motion/CardDisclosureMotion.js';
import { DISCLOSURE_LAYOUT_EVENT } from '../../../frontend/comfyui/ui/surface/motion/DisclosureLayout.js';

afterEach(() => {
  document.body.replaceChildren();
  jest.restoreAllMocks();
});

/** Model intrinsic card sizing and the browser animation completion boundary. */
function fixture() {
  const target = document.createElement('div');
  target.style.height = '200px';
  target.style.overflow = 'visible';
  const root = document.createElement('div');
  root.className = 'lg-node';
  root.dataset.scStyleNode = '';
  root.style.height = '200px';
  const wrapper = document.createElement('div');
  wrapper.dataset.testid = 'node-inner-wrapper';
  wrapper.style.border = '1px solid';
  const header = document.createElement('div');
  header.dataset.testid = 'node-header-1';
  header.style.height = '49px';
  wrapper.append(header);
  root.append(wrapper);
  target.append(root);
  document.body.append(target);
  const effects: { frames: Keyframe[]; cancel: ReturnType<typeof jest.fn>; finish(): void }[] = [];
  Object.defineProperty(target, 'animate', {
    value: (frames: Keyframe[]) => {
      let finish = (): void => undefined;
      const finished = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const effect = { frames, finished, cancel: jest.fn(), finish: () => finish() };
      effects.push(effect);
      return effect;
    },
  });
  return { target, root, effects, motion: new CardDisclosureMotion(target) };
}

test('keeps native content mounted until closing completes and then releases owned clipping', async () => {
  const { target, effects, motion } = fixture();
  const apply = jest.fn();
  const layout = jest.fn();
  target.addEventListener(DISCLOSURE_LAYOUT_EVENT, layout);
  motion.toggle(false, apply);
  expect(apply).not.toHaveBeenCalled();
  expect(effects[0]?.frames).toEqual([{ height: '200px' }, { height: '51px' }]);
  expect(target.style.overflow).toBe('clip');
  expect(target.hasAttribute('data-sc-disclosing')).toBe(true);
  expect(target.dataset.scDisclosureHeight).toBe('51');
  expect(layout).toHaveBeenCalledTimes(1);
  effects[0]?.finish();
  await Promise.resolve();
  expect(apply).toHaveBeenCalledWith(true);
  expect(target.style.overflow).toBe('visible');
  expect(target.hasAttribute('data-sc-disclosing')).toBe(false);
  expect(target.hasAttribute('data-sc-disclosure-height')).toBe(false);
  expect(layout).toHaveBeenCalledTimes(2);
  motion.dispose();
});

test('reverses mid-close and ignores stale completions and disposal', async () => {
  const { effects, motion } = fixture();
  const apply = jest.fn();
  motion.toggle(false, apply);
  motion.toggle(false, apply);
  expect(effects[0]?.cancel).toHaveBeenCalledTimes(1);
  expect(apply).toHaveBeenCalledWith(false);
  effects[0]?.finish();
  await Promise.resolve();
  expect(apply).not.toHaveBeenCalledWith(true);
  motion.dispose();
  effects[1]?.finish();
  await Promise.resolve();
  expect(apply).not.toHaveBeenCalledWith(true);
});

test('reopens retained fields from the visible extent without waiting for a second mount', () => {
  const { target, effects, motion } = fixture();
  const apply = jest.fn();
  const geometry = {
    closedHeight: () => 80,
    expandedHeight: () => 200,
    settle: jest.fn(async () => undefined),
  };
  motion.toggle(false, apply, geometry);
  target.style.height = '130px';
  motion.toggle(false, apply, geometry);
  expect(geometry.settle).not.toHaveBeenCalled();
  expect(effects[1]?.frames).toEqual([{ height: '130px' }, { height: '200px' }]);
  expect(target.dataset.scDisclosureHeight).toBe('200');
  motion.dispose();
});

test('skips animation under reduced motion or when the appearance is disabled', () => {
  const { target, root, effects, motion } = fixture();
  const apply = jest.fn();
  root.removeAttribute('data-sc-style-node');
  motion.toggle(false, apply);
  expect(apply).toHaveBeenCalledWith(true);
  expect(effects).toHaveLength(0);
  root.dataset.scStyleNode = '';
  const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: true }),
  });
  try {
    motion.toggle(true, apply);
    expect(apply).toHaveBeenCalledWith(false);
    expect(effects).toHaveLength(0);
    expect(target.hasAttribute('data-sc-disclosing')).toBe(false);
  } finally {
    if (original) Object.defineProperty(window, 'matchMedia', original);
    else Reflect.deleteProperty(window, 'matchMedia');
  }
  motion.dispose();
});

test('retains the latest user choice when a view unmount interrupts closing', () => {
  const { effects, motion } = fixture();
  const apply = jest.fn();
  motion.toggle(false, apply);
  motion.dispose();
  expect(apply).toHaveBeenCalledWith(true);
  expect(effects[0]?.cancel).toHaveBeenCalledTimes(1);
});

test('commits the previous state owner before another disclosure takes over the same mount', () => {
  const { target, motion, effects } = fixture();
  const advanced = jest.fn(),
    node = jest.fn();
  motion.toggle(false, advanced, { closedHeight: () => 100, contentLayout: 'fill' }, advanced);
  expect(target.dataset.scDisclosureLayout).toBe('fill');
  motion.toggle(false, node, { closedHeight: () => 50 }, node);
  expect(target.dataset.scDisclosureLayout).toBe('intrinsic');
  expect(advanced).toHaveBeenCalledWith(true);
  expect(node).not.toHaveBeenCalled();
  expect(effects[0]?.cancel).toHaveBeenCalled();
  expect(effects[1]?.frames).toEqual([{ height: '200px' }, { height: '50px' }]);
  motion.dispose();
  expect(node).toHaveBeenCalledWith(true);
  expect(target.hasAttribute('data-sc-disclosure-layout')).toBe(false);
});

test('animates a native content resize to its settled destination and restores inline geometry', async () => {
  const { target, root, effects, motion } = fixture();
  let settle = (): void => undefined;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  motion.resize(
    () => {
      root.style.height = '80px';
    },
    { settle: () => settled },
  );
  expect(target.style.height).toBe('200px');
  expect(target.style.overflow).toBe('clip');
  expect(effects).toHaveLength(0);
  root.style.height = '60px';
  settle();
  await Promise.resolve();
  expect(effects[0]?.frames).toEqual([{ height: '200px' }, { height: '60px' }]);
  expect(target.dataset.scDisclosureHeight).toBe('60');
  effects[0]?.finish();
  await Promise.resolve();
  expect(target.style.height).toBe('200px');
  expect(target.style.overflow).toBe('visible');
  expect(target.hasAttribute('data-sc-disclosing')).toBe(false);
  motion.dispose();
});

test('animates reordered prompt membership in the normal Comfy appearance', () => {
  const { target, root, effects, motion } = fixture();
  root.removeAttribute('data-sc-style-node');
  motion.resize(() => {
    root.style.height = '80px';
  });
  expect(effects[0]?.frames).toEqual([{ height: '200px' }, { height: '80px' }]);
  expect(target.dataset.scDisclosureHeight).toBe('80');
  motion.dispose();
});

test('reverses content resizing and ignores stale settlement and animation completion', async () => {
  const { target, root, effects, motion } = fixture();
  let settle = (): void => undefined;
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  motion.resize(
    () => {
      root.style.height = '60px';
    },
    { settle: () => settled, contentLayout: 'fill' },
  );
  expect(target.dataset.scDisclosureLayout).toBe('fill');
  motion.resize(() => {
    root.style.height = '240px';
  });
  expect(target.dataset.scDisclosureLayout).toBe('intrinsic');
  expect(effects[0]?.frames).toEqual([{ height: '200px' }, { height: '240px' }]);
  settle();
  await Promise.resolve();
  expect(effects).toHaveLength(1);
  motion.dispose();
  effects[0]?.finish();
  await Promise.resolve();
  expect(target.style.height).toBe('200px');
  expect(target.hasAttribute('data-sc-disclosure-height')).toBe(false);
  expect(target.hasAttribute('data-sc-disclosure-layout')).toBe(false);
});

test('uses the prepared source extent without reading a changed layout again', () => {
  const { target, root, effects, motion } = fixture();
  const fromHeight = motion.captureHeight();
  target.style.height = '160px';
  motion.resize(
    () => {
      root.style.height = '80px';
    },
    { fromHeight },
  );
  expect(effects[0]?.frames).toEqual([{ height: '200px' }, { height: '80px' }]);
  motion.dispose();
});

test('does not animate unchanged geometry or reduced-motion content updates', () => {
  const { target, root, effects, motion } = fixture();
  motion.resize(() => undefined);
  expect(effects).toHaveLength(0);
  expect(target.hasAttribute('data-sc-disclosing')).toBe(false);
  const apply = jest.fn();
  const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: () => ({ matches: true }),
  });
  try {
    motion.resize(() => {
      apply();
      root.style.height = '80px';
    });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(effects).toHaveLength(0);
    expect(target.hasAttribute('data-sc-disclosing')).toBe(false);
  } finally {
    if (original) Object.defineProperty(window, 'matchMedia', original);
    else Reflect.deleteProperty(window, 'matchMedia');
  }
  motion.dispose();
});

test('releases temporary geometry when native rendering fails during a content update', () => {
  const { target, motion } = fixture();
  const error = new Error('Native renderer failed');
  expect(() =>
    motion.resize(() => {
      throw error;
    }),
  ).toThrow(error);
  expect(target.style.height).toBe('200px');
  expect(target.style.overflow).toBe('visible');
  expect(target.hasAttribute('data-sc-disclosing')).toBe(false);
  motion.dispose();
});
