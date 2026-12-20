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
/** Read the root document graph owned by the Comfy application. */
import type { ComfyApplication, ComfyGraph } from '../types/graph.js';
import { isRecord, type UnknownRecord } from '../types/common.js';

/** Read the live root at the point of use, including when the host has no root. */
export function comfyApplicationRootGraph(app: UnknownRecord): unknown {
  return app.rootGraph;
}

/** Read the stored graph after checking the application supplied by a live integration. */
export function graphFromComfyApplicationRecord(readApp: () => unknown): unknown {
  // The integration can replace its application between the record check and graph access.
  return isRecord(readApp()) ? (readApp() as UnknownRecord).graph : null;
}

interface ApplicationGraphHost<Graph> {
  readonly graph?: Graph | null;
}

/** Layout, debug views and Flavor projection treat every falsy application graph as absent. */
export function availableComfyApplicationGraph<Graph>(
  app: ApplicationGraphHost<Graph> | null | undefined,
): Graph | null {
  return app?.graph || null;
}

/** Import and masonry preserve any application graph value other than null or undefined. */
export function nullableComfyApplicationGraph<Graph>(
  app: ApplicationGraphHost<Graph> | null | undefined,
): Graph | null {
  return app?.graph ?? null;
}

/** Closing a workflow checks its explicit document root and re-reads it before serialization. */
export function checkedComfyDocumentRoot(app: UnknownRecord): unknown {
  return isRecord(comfyApplicationRootGraph(app)) ? comfyApplicationRootGraph(app) : app.graph;
}

/** Thumbnail traversal consults the legacy graph only when the explicit document root is absent. */
export function comfyDocumentRootOrGraph(app: UnknownRecord): unknown {
  return comfyApplicationRootGraph(app) ?? app.graph;
}

/** Read the root currently installed on the application, preserving an absent graph. */
export function optionalComfyApplicationGraph(
  app: ComfyApplication | null | undefined,
): ComfyGraph | undefined {
  return app?.graph;
}
