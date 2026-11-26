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
import type { CanvasMessage, CanvasMaskMessage } from './CanvasRuntime.js';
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

/** Identify one navigation without accepting duplicate or partially matched identities. */
export function panelNavigation(search: string): { host: string; session: string } | null {
  const query = new URLSearchParams(search);
  const host = query.get('sc-panel-host');
  const session = query.get('sc-panel-session');
  if (
    !host ||
    !session ||
    !/^[a-zA-Z0-9._-]{1,128}(?![\s\S])/.test(host) ||
    !/^[a-zA-Z0-9-]{16,80}(?![\s\S])/.test(session) ||
    query.getAll('sc-panel-host').length !== 1 ||
    query.getAll('sc-panel-session').length !== 1
  )
    return null;
  return { host, session };
}
