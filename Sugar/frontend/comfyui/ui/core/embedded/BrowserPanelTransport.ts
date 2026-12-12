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
/** Define browser delivery for the existing portable editor protocols. */
import type { PanelMessage } from './PanelRuntime.js';
import type {
  CanvasMessage,
  CanvasMaskMessage,
  PackedCanvasOverviewRequest,
} from './CanvasRuntime.js';
import type { MemoryClientMessage } from '../memory/MemoryHostProtocol.js';
import type { NamedUpdatesClientMessage, UpdatesClientMessage } from './UpdatesRuntime.js';
import type { ReleaseNotesClientMessage } from './ReleaseNotesRuntime.js';
import type { BackendClientMessage } from './BackendRuntime.js';
import type { UpdateReportClientMessage } from './UpdateReportRuntime.js';
import type { FileChoiceClientMessage } from './FileChoiceRuntime.js';
import type { CanvasRendererClientMessage } from './CanvasRendererRuntime.js';
import type {
  LinedSessionNoticeClientMessage,
  SessionNoticeClientMessage,
} from './SessionNoticeRuntime.js';

/** Keep editor transport mechanics outside the embedded application lifecycle. */
export interface BrowserPanelTransport {
  readonly session: string;
  send(
    message:
      | PanelMessage
      | CanvasMessage
      | PackedCanvasOverviewRequest
      | CanvasMaskMessage
      | MemoryClientMessage
      | UpdatesClientMessage
      | NamedUpdatesClientMessage
      | ReleaseNotesClientMessage
      | SessionNoticeClientMessage
      | LinedSessionNoticeClientMessage
      | BackendClientMessage
      | UpdateReportClientMessage
      | FileChoiceClientMessage
      | CanvasRendererClientMessage,
  ): void;
  subscribe(receive: (value: unknown) => void): () => void;
}

const hostKey = 'sc-panel-host';
const sessionKey = 'sc-panel-session';
const transportKey = 'sc-panel-transport';

/** A route may explicitly require native delivery or let the installed bridge decide. */
export function panelTransportPreference(search: string): 'native' | 'automatic' | 'invalid' {
  const query = new URLSearchParams(search);
  const kind = query.get(transportKey);
  if (query.getAll(transportKey).length > 1 || (kind !== null && kind !== 'native'))
    return 'invalid';
  return kind === 'native' ? 'native' : 'automatic';
}

/** A native bridge may supply identity after Comfy removes every panel parameter from its route. */
export function panelNavigation(
  search: string,
  injected?: Record<string, unknown>,
): { host: string; session: string } | null {
  let query = new URLSearchParams(search);
  if (
    injected &&
    ![hostKey, sessionKey, transportKey].some((key) => query.has(key)) &&
    typeof injected.host === 'string' &&
    typeof injected.session === 'string'
  )
    query = new URLSearchParams({ [hostKey]: injected.host, [sessionKey]: injected.session });
  const host = query.get(hostKey);
  const session = query.get(sessionKey);
  if (
    !host ||
    !session ||
    !/^[a-zA-Z0-9._-]{1,128}(?![\s\S])/.test(host) ||
    !/^[a-zA-Z0-9-]{16,80}(?![\s\S])/.test(session) ||
    query.getAll(hostKey).length !== 1 ||
    query.getAll(sessionKey).length !== 1
  )
    return null;
  return { host, session };
}
