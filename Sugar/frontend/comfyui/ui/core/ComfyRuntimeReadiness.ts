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
/** Share the existing Comfy connection lifecycle with pending native acquisitions. */
const generations = new WeakMap<Document, AbortController>();

/** Capture readiness before starting work, including a reconnect during the request. */
export function comfyRuntimeReadiness(document: Document): AbortSignal {
  let current = generations.get(document);
  if (!current) {
    current = new AbortController();
    generations.set(document, current);
  }
  return current.signal;
}

/** Resume only consumers of the previous connection, without a page listener or polling. */
export function advanceComfyRuntimeReadiness(document: Document): void {
  const previous = generations.get(document);
  generations.delete(document);
  previous?.abort();
}
