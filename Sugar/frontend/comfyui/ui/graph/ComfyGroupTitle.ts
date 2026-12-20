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
/**
 * Read, observe and temporarily mask the native LiteGraph group title.
 */
import type { ComfyGroup } from '../types/graph.js';

type GroupTitleChangeHandler = (group: ComfyGroup, next: string, previous: string) => void;

interface GroupTitleState {
  mute: boolean;
  release(): void;
}

const groupState = new WeakMap<ComfyGroup, GroupTitleState>();

function trimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Read the display title from the live accessor after validating its current shape. */
export function groupDisplayTitle(group: ComfyGroup | null | undefined): string {
  return typeof group?.title === 'string' ? group.title.trim() : '';
}

/** Preserve authored whitespace when recording a dirty-state snapshot. */
export function snapshotGroupTitle(group: ComfyGroup): string {
  return typeof group.title === 'string' ? group.title : '';
}

/** Notify the native setter when the stored spelling differs. */
export function assignGroupTitle(group: ComfyGroup, value: string): void {
  if (group.title !== value) group.title = value;
}

function titleDescriptor(group: ComfyGroup): PropertyDescriptor | undefined {
  for (
    let owner: object | null = group;
    owner;
    owner = Object.getPrototypeOf(owner) as object | null
  ) {
    const property = Object.getOwnPropertyDescriptor(owner, 'title');
    if (property) return property;
  }
  return undefined;
}

/** Watch a managed group until reconciliation releases its title or another presenter takes over. */
export function watchGroupTitle(group: ComfyGroup, onChange: GroupTitleChangeHandler): () => void {
  groupState.get(group)?.release();
  const original = Object.getOwnPropertyDescriptor(group, 'title');
  const property = original ?? titleDescriptor(group);
  if (
    original?.configurable === false ||
    property?.writable === false ||
    (property && 'get' in property && !property.set)
  ) {
    throw new TypeError('The native group title cannot be watched.');
  }
  let current = trimmed(group.title);
  let edited = false;
  const read = () => (property?.get ? trimmed(property.get.call(group)) : current);
  const write = (value: unknown) => {
    if (groupState.get(group) !== state) return;
    const previous = read();
    const normalized = trimmed(value);
    property?.set?.call(group, normalized);
    current = normalized;
    edited = true;
    const next = read();
    if (groupState.get(group) === state && !state.mute && next !== previous)
      onChange(group, next, previous);
  };
  const state: GroupTitleState = {
    mute: false,
    release() {
      if (groupState.get(group) !== state) return;
      groupState.delete(group);
      const installed = Object.getOwnPropertyDescriptor(group, 'title');
      if (installed?.get !== read || installed.set !== write) return;
      if (original) {
        Object.defineProperty(
          group,
          'title',
          'value' in original && edited ? { ...original, value: current } : original,
        );
      } else {
        delete group.title;
        if (edited && !property?.set) group.title = current;
      }
    },
  };
  Object.defineProperty(group, 'title', {
    get: read,
    set: write,
    enumerable: original?.enumerable ?? true,
    configurable: true,
  });
  groupState.set(group, state);
  return state.release;
}

/** Apply a normalized alias without feeding it back to the rename listener. */
export function syncGroupTitle(group: ComfyGroup, value: string): boolean {
  if (trimmed(group.title) === value) return false;
  const state = groupState.get(group);
  const previous = state?.mute ?? false;
  if (state) state.mute = true;
  try {
    group.title = value;
  } finally {
    if (state) state.mute = previous;
  }
  return true;
}

/** Hide the native label during painting and restore its original property descriptor. */
export function withHiddenGroupTitle(group: ComfyGroup, draw: () => void): void {
  const titleDescriptor = Object.getOwnPropertyDescriptor(group, 'title');
  try {
    Object.defineProperty(group, 'title', {
      value: '',
      writable: true,
      enumerable: titleDescriptor?.enumerable ?? true,
      configurable: true,
    });
    draw();
  } finally {
    if (titleDescriptor) {
      Object.defineProperty(group, 'title', titleDescriptor);
    } else {
      delete group.title;
    }
  }
}
