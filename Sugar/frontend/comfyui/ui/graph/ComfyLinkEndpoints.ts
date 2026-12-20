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
/** Read and update the node and slot at each end of a native Comfy graph link. */
import type { ComfyLink, GraphId } from '../types/graph.js';

interface ComfyLinkEndpointRecord {
  origin_slot?: unknown;
  target_slot?: unknown;
  origin_id?: unknown;
  target_id?: unknown;
}

/** Prefer the native origin ID, falling back to the older origin property only when nullish. */
export function comfyLinkOriginId(link: ComfyLink): GraphId | null | undefined {
  return canonicalLinkOriginId(link) ?? link.origin;
}

/** Read the target independently so origin-only traversal never evaluates its getter. */
export function comfyLinkTargetId(link: ComfyLink): GraphId | null | undefined {
  return canonicalLinkTargetId(link) ?? link.target;
}

/** Read the canonical field alone for native widgets and serialized workflow records. */
export function canonicalLinkOriginId<Link extends ComfyLinkEndpointRecord>(
  link: Link,
): Link['origin_id'] {
  return link.origin_id;
}

/** Preserve the missing target on canonical-only contracts even when an alias exists. */
export function canonicalLinkTargetId<Link extends ComfyLinkEndpointRecord>(
  link: Link,
): Link['target_id'] {
  return link.target_id;
}

/** Update the canonical origin on a reconstructed link or cloned workflow record. */
export function setCanonicalLinkOriginId<Link extends ComfyLinkEndpointRecord>(
  link: Link,
  value: Link['origin_id'],
): void {
  link.origin_id = value;
}

/** Update the canonical target without modifying an older alias alongside it. */
export function setCanonicalLinkTargetId<Link extends ComfyLinkEndpointRecord>(
  link: Link,
  value: Link['target_id'],
): void {
  link.target_id = value;
}

/** Read the current origin socket index without coercing a missing or malformed value. */
export function comfyLinkOriginSlot<Link extends ComfyLinkEndpointRecord>(
  link: Link,
): Link['origin_slot'] {
  return link.origin_slot;
}

/** Narrow a live socket index while leaving the caller's subsequent read observable. */
export function hasNumericLinkOriginSlot<Link extends ComfyLinkEndpointRecord>(
  link: Link,
  accepts?: (value: number) => boolean,
): link is Link & { origin_slot: number } {
  const slot = comfyLinkOriginSlot(link);
  return typeof slot === 'number' && (accepts === undefined || accepts(slot));
}

/** Assign the origin socket on a reconstructed host link without touching its other endpoint. */
export function setComfyLinkOriginSlot<Link extends ComfyLinkEndpointRecord>(
  link: Link,
  slot: Link['origin_slot'],
): void {
  link.origin_slot = slot;
}

/** Read the current target socket index without coercing a missing or malformed value. */
export function comfyLinkTargetSlot<Link extends ComfyLinkEndpointRecord>(
  link: Link,
): Link['target_slot'] {
  return link.target_slot;
}

/** Narrow a live socket index while leaving the caller's subsequent read observable. */
export function hasNumericLinkTargetSlot<Link extends ComfyLinkEndpointRecord>(
  link: Link,
  accepts?: (value: number) => boolean,
): link is Link & { target_slot: number } {
  const slot = comfyLinkTargetSlot(link);
  return typeof slot === 'number' && (accepts === undefined || accepts(slot));
}

/** Assign the target socket on a reconstructed host link without touching its other endpoint. */
export function setComfyLinkTargetSlot<Link extends ComfyLinkEndpointRecord>(
  link: Link,
  slot: Link['target_slot'],
): void {
  link.target_slot = slot;
}

/** Keep a link's native ID untouched so each lookup can apply its own equality policy. */
export function comfyLinkId(link: ComfyLink): GraphId | null | undefined {
  return link.id;
}

/** Preserve socket getter order when filling a missing type on the local reconstruction. */
export function supplyComfyLinkType(link: ComfyLink, read: () => unknown): void {
  if (!link.type && read()) link.type = read();
}
