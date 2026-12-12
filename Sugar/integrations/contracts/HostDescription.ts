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
 * Name the protocols and capabilities a host declares in its description.
 *
 * Each protocol is identified by its schema's message name and fixed envelope version. Each
 * capability names one behaviour a host offers; absence means the host does not offer it, and a
 * changed behaviour receives a new name instead of reusing an old one.
 */
import type { HostProtocol } from './HostProtocol.generated.js';

export type {
  HostCapability,
  HostDescriptionMessage,
  HostProtocol,
} from './HostProtocol.generated.js';

/** The panel-channel protocols SugarCubes reads, at the version each schema fixes. */
export const HOST_PROTOCOLS = Object.freeze({
  panel: Object.freeze({ name: 'sugarcubes.panel', version: 3 }),
  canvas: Object.freeze({ name: 'sugarcubes.canvas', version: 3 }),
  canvasMasks: Object.freeze({ name: 'sugarcubes.canvas.masks', version: 2 }),
  memory: Object.freeze({ name: 'sugarcubes.memory', version: 1 }),
  updates: Object.freeze({ name: 'sugarcubes.updates', version: 1 }),
  releaseNotes: Object.freeze({ name: 'sugarcubes.release-notes', version: 1 }),
  sessionNotice: Object.freeze({ name: 'sugarcubes.session-notice', version: 1 }),
  fileDrag: Object.freeze({ name: 'sugarcubes.file-drag', version: 1 }),
  backend: Object.freeze({ name: 'sugarcubes.backend', version: 1 }),
  updateReport: Object.freeze({ name: 'sugarcubes.update-report', version: 1 }),
  fileChoice: Object.freeze({ name: 'sugarcubes.file-choice', version: 1 }),
  canvasRenderer: Object.freeze({ name: 'sugarcubes.canvas-renderer', version: 1 }),
} as const satisfies Readonly<Record<string, HostProtocol>>);

/** The capabilities SugarCubes reads from a host description. */
export const HOST_CAPABILITIES = Object.freeze({
  /** The host's configured presentation replaces the user's saved appearance while embedded. */
  hostStyles: 'presentation.host-styles',
  /** The host's configured accent is the system accent, offered as a choice beside a custom one. */
  systemAccent: 'presentation.system-accent',
  /** The host presents output images itself; the page never falls back to browser images. */
  hostOutputSurface: 'output.host-surface',
  /** Besides sugarcubes.updates version 1, the host answers version 2 on the same channel, whose states name the product they describe. */
  namedUpdates: 'updates.product-name',
  /** Besides sugarcubes.session-notice version 1, the host answers version 2 on the same channel, whose notices include lines the host words itself. */
  noticeLines: 'session-notice.lines',
  /** The host takes up to 64 acrylic regions in one canvas geometry message, where a host without this takes two. */
  backdropRegions: 'canvas.backdrop-regions',
  /** The host accepts canvas version 4 overview requests with up to 32 cells and answers them on the version 3 surface reply channel. */
  packedOverview: 'canvas.packed-overview',
  /** In this host's browser, SugarCubes owns the context menu of every text field, including the host application's own fields; without it, SugarCubes owns only its own fields. */
  textMenus: 'editing.text-menus',
  /** Besides desktop-session checkpoint version 1, the host takes and keeps checkpoint version 2, whose entries also name where each workflow's masonry is scrolled; it gives a checkpoint back as version 1 when no entry names a scroll. */
  checkpointScroll: 'session.checkpoint-scroll',
  /** The host accepts a version 2 reload command on the backend channel to replace the frontend and retain the running backend. */
  reloadFrontend: 'frontend.reload',
  /** The host accepts a version 2 restart command on the backend channel for a running ComfyUI process it owns. */
  restartBackend: 'backend.restart',
} as const);

/** One capability name SugarCubes reads. */
export type HostCapabilityName = (typeof HOST_CAPABILITIES)[keyof typeof HOST_CAPABILITIES];

/** The content of a host description, without its session envelope. */
export interface HostDescriptionContent {
  readonly protocols: readonly HostProtocol[];
  readonly capabilities: readonly { readonly name: string }[];
}
