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
/** Clone serialized native contents with isolated runtime node identities and unchanged Cube symbols. */
import { linkTupleField, setLinkTupleEndpoint } from '../../graph/ComfyLinkTuple.js';
import {
  canonicalLinkOriginId,
  canonicalLinkTargetId,
  setCanonicalLinkOriginId,
  setCanonicalLinkTargetId,
} from '../../graph/ComfyLinkEndpoints.js';
import type { UnknownRecord } from '../../types/common.js';
import { isRecord } from '../../types/common.js';
import type { NativeCubeSubgraph } from '../ComfyCubeGraphBuilder.js';

/** Detach native widget-store identities while preserving connections, literal values and symbols. */
export function cloneNativeCubeDefinition(
  original: Pick<NativeCubeSubgraph, 'asSerialisable'>,
  createId: () => string,
): UnknownRecord {
  if (!original.asSerialisable)
    throw new TypeError('Cube definition serialization is unavailable.');
  const data: unknown = JSON.parse(JSON.stringify(original.asSerialisable()));
  if (!isRecord(data) || !Array.isArray(data.nodes))
    throw new TypeError('Cube definition serialization must contain nodes.');
  renewDefinitionNodeIds(data, createId);
  return data;
}

/**
 * Give the nodes of serialized definition content identities no other graph of a workflow has.
 *
 * ComfyUI 0.29 keeps a field's value under its node's identity in the whole workflow, so a second
 * definition with the same inner identities would write its values into the first one. Links and
 * exposed widgets follow; the returned map lets references from outside follow too.
 */
export function renewDefinitionNodeIds(
  data: UnknownRecord,
  createId: () => string,
): ReadonlyMap<string, string> {
  const nodes: readonly unknown[] = Array.isArray(data.nodes) ? data.nodes : [];
  const ids = new Map<string, string>();
  const reserved = new Set<string>();
  for (const node of nodes) {
    if (!isRecord(node) || (typeof node.id !== 'string' && typeof node.id !== 'number'))
      throw new TypeError('Cube definition contains an invalid node identity.');
    if (reserved.has(String(node.id)))
      throw new Error('Cube definition node identities are duplicated.');
    reserved.add(String(node.id));
  }
  for (const node of nodes) {
    if (!isRecord(node) || (typeof node.id !== 'string' && typeof node.id !== 'number'))
      throw new TypeError('Cube definition contains an invalid node identity.');
    const id = createId().trim();
    if (!id || reserved.has(id) || [...ids.values()].includes(id))
      throw new Error('Copied Cube node identity is unavailable.');
    ids.set(String(node.id), id);
    node.id = id;
  }
  for (const link of [data.links, data.floatingLinks].flatMap((links): unknown[] =>
    Array.isArray(links) ? links : [],
  )) {
    if (Array.isArray(link)) {
      for (const field of ['originId', 'targetId'] as const) {
        const replacement =
          ids.get(String(linkTupleField(link, field))) ?? linkTupleField(link, field);
        setLinkTupleEndpoint(link, field, replacement);
      }
    } else if (isRecord(link)) {
      setCanonicalLinkOriginId(
        link,
        ids.get(String(canonicalLinkOriginId(link))) ?? canonicalLinkOriginId(link),
      );
      setCanonicalLinkTargetId(
        link,
        ids.get(String(canonicalLinkTargetId(link))) ?? canonicalLinkTargetId(link),
      );
    }
  }
  remapNativeReferences(data.widgets, ids);
  for (const node of nodes)
    if (isRecord(node) && isRecord(node.properties))
      remapNativeReferences(node.properties.previewExposures, ids);
  return ids;
}

/** Let a wrapper node's promoted widgets and previews follow the renewed nodes of its definition. */
export function followRenewedNodeIds(
  wrapperProperties: unknown,
  ids: ReadonlyMap<string, string>,
): void {
  if (!isRecord(wrapperProperties)) return;
  const { proxyWidgets, previewExposures } = wrapperProperties;
  for (const entry of Array.isArray(proxyWidgets) ? proxyWidgets : [])
    if (Array.isArray(entry)) entry[0] = ids.get(String(entry[0])) ?? entry[0];
  for (const entry of Array.isArray(previewExposures) ? previewExposures : [])
    if (isRecord(entry))
      entry.sourceNodeId = ids.get(String(entry.sourceNodeId)) ?? entry.sourceNodeId;
}

/** Rewrite native promoted and preview references without interpreting user widget values. */
function remapNativeReferences(value: unknown, ids: ReadonlyMap<string, string>): void {
  if (Array.isArray(value)) {
    for (const item of value) remapNativeReferences(item, ids);
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'nodeId') value[key] = ids.get(String(item)) ?? item;
    else if (isRecord(item) || Array.isArray(item)) remapNativeReferences(item, ids);
  }
}
