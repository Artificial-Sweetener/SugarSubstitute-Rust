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
  current: string;
  mute: boolean;
  onChange: GroupTitleChangeHandler | null;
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

function ensureState(group: ComfyGroup): GroupTitleState {
  let state = groupState.get(group);
  if (!state) {
    state = { current: trimmed(group.title), mute: false, onChange: null };
    groupState.set(group, state);
  }
  return state;
}

/**
 * Ensure group title watcher.
 */
export function ensureGroupTitleWatcher(
  group: ComfyGroup | null | undefined,
  onChange: GroupTitleChangeHandler | null,
): void {
  if (!group || group.__sugarcubes_title_watch) {
    return;
  }
  const state = ensureState(group);
  state.current = trimmed(group.title);
  state.onChange = onChange;
  Object.defineProperty(group, 'title', {
    get() {
      return state.current;
    },
    set(value: unknown) {
      const next = trimmed(value);
      const prev = state.current;
      state.current = next;
      if (!state.mute && prev !== next) {
        state.onChange?.(group, next, prev);
      }
    },
    enumerable: true,
    configurable: true,
  });
  group.__sugarcubes_title_watch = true;
}

/** Apply a normalized alias without feeding it back to the rename listener. */
export function syncGroupTitle(group: ComfyGroup, value: string): boolean {
  if (trimmed(group.title) === value) return false;
  const state = groupState.get(group);
  if (state) state.mute = true;
  group.title = value;
  if (state) state.mute = false;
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
