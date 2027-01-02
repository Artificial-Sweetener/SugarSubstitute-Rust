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
/** Capture the native Pinia subscription shared by Comfy's workspace, workflows and queue settings. */
import type { UnknownRecord } from '../types/common.js';

interface ComfyObservableStore extends UnknownRecord {
  $subscribe?: unknown;
}

type ComfySubscription = (listener: () => void, flush: 'sync' | 'post') => unknown;

/** Retain the current method and receiver until installation, including the host's raw teardown value. */
export function captureComfyStoreSubscription(
  store: ComfyObservableStore,
  scope: 'tree' | 'top-level' = 'tree',
): ComfySubscription | null {
  const subscribe = store.$subscribe;
  if (typeof subscribe !== 'function') return null;
  return (listener, flush) => {
    const options = { detached: true, flush };
    return subscribe.call(
      store,
      listener,
      scope === 'top-level' ? { ...options, deep: 1 } : options,
    );
  };
}
