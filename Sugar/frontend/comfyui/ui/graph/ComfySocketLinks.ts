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
/** Read the singular and plural native socket link representations. */
import type { ComfyInput, ComfyOutput, GraphId } from '../types/graph.js';

interface NativeSocketLinks {
  link?: unknown;
  links?: unknown;
}

/** Read the singular link without coalescing a present null or malformed ID. */
export function comfySocketLink<Socket extends NativeSocketLinks>(socket: Socket): Socket['link'] {
  return socket.link;
}

/** A detached, sparse or missing socket has no singular link. */
export function optionalComfySocketLink<Socket extends NativeSocketLinks>(
  socket: Socket | null | undefined,
): Socket['link'] | undefined {
  return socket?.link;
}

/** Version replacement and projected widgets test the singular link once before resolving the current ID. */
export function hasCurrentComfySocketLink<Socket extends NativeSocketLinks>(
  socket: Socket,
): socket is Socket & { link: NonNullable<Socket['link']> } {
  return socket.link != null;
}

/** Let model traversal distinguish an absent socket or ID before checking the current ID for null. */
export function hasDefinedComfySocketLink<Socket extends NativeSocketLinks>(
  socket: Socket | undefined,
): socket is Socket & { link: Exclude<Socket['link'], undefined> } {
  return socket?.link !== undefined;
}

/** Preserve both strict comparisons and the subsequent read by a connected-input consumer. */
export function hasComfySocketLink<Socket extends NativeSocketLinks>(
  socket: Socket,
): socket is Socket & { link: NonNullable<Socket['link']> } {
  return socket.link !== null && socket.link !== undefined;
}

/** Read the stored collection without normalizing the caller's fallback. */
export function comfySocketLinks<Socket extends NativeSocketLinks>(
  socket: Socket,
): Socket['links'] {
  return socket.links;
}

/** Validate a saved or live socket's collection before rereading it. */
export function hasComfySocketLinkArray<Socket extends NativeSocketLinks>(
  socket: Socket,
): socket is Socket & { links: unknown[] } {
  return Array.isArray(socket.links);
}

/** Projection uses the plural IDs first and appends a present singular ID, including duplicates. */
export function allComfySocketLinkIds(socket: ComfyInput | ComfyOutput): GraphId[] {
  return [...(socket.links ?? []), ...(hasComfySocketLink(socket) ? [socket.link] : [])];
}

/** Reconstruct output links from the singular historical form only when the plural collection is not an array. */
export function preferredComfyOutputLinkIds(output: ComfyOutput | undefined): GraphId[] {
  return Array.isArray(output?.links) ? output.links : output?.link != null ? [output.link] : [];
}

/** A legacy node clone clears its singular input when the subgraph no longer retains that link. */
export function clearComfySocketLink(socket: NativeSocketLinks): void {
  socket.link = null;
}

/** A copied legacy output retains its filtered collection or records an explicit null. */
export function setComfySocketLinks(socket: NativeSocketLinks, links: unknown[] | null): void {
  socket.links = links;
}
