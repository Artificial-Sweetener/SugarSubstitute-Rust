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
/** Follow the moments at which ComfyUI has recorded the workflow as it now stands. */
import { ComfyApiEvents } from './ComfyApiEvents.js';

/** Tells its listeners that every change made so far is in the workflow's undo history. */
export interface ComfyRecordedChanges {
  subscribe(listener: () => void): () => void;
}

/** ComfyUI announces each step it records, whoever asked for it, on its API client. */
export function comfyRecordedChanges(api: unknown): ComfyRecordedChanges {
  const eventApi = new ComfyApiEvents(api);
  return {
    subscribe: (listener) => {
      eventApi.addEventListener('graphChanged', listener);
      return () => eventApi.removeEventListener('graphChanged', listener);
    },
  };
}
