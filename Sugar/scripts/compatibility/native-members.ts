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
/** Classify host property reads across direct access, destructuring and reflected keys. */
import ts from 'typescript';

const linkEndpointFields = new Set(['origin_id', 'target_id', 'origin', 'target']);
const nativeLinkTypes = new Set(['ComfyLink', 'ComfyLinkEndpointRecord']);
const nativeNodeIdentities = new Set(['ComfyNode', 'NativeGraphNode', 'NativeBoundaryNode']);
const nativeSubgraphNodes = new Set([
  'ComfyNode',
  'CubeNode',
  'NativeConversionNode',
  'NativeSubgraphNode',
  'TraversableSubgraphNode',
  'CubeExternalInterfaceNode',
]);

/** Return the host interaction when its receiver or declared property identifies the boundary. */
export function nativeMemberKind(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  name: string,
): string | null {
  if (!linkEndpointFields.has(name) && !['getLink', 'graph', 'subgraph', 'id'].includes(name))
    return null;
  const value = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const types = value.isUnionOrIntersection() ? value.types : [value];
  for (const type of types) {
    const property = type.getProperty(name);
    const owners =
      property?.declarations?.map((member) =>
        ts.isInterfaceDeclaration(member.parent) ? member.parent.name.text : '',
      ) ?? [];
    const symbol = type.getSymbol()?.name ?? '';
    if (linkEndpointFields.has(name)) {
      const rawEndpoint =
        (name === 'origin_id' || name === 'target_id') &&
        !property &&
        (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown));
      if (
        rawEndpoint ||
        nativeLinkTypes.has(symbol) ||
        owners.some((owner) => nativeLinkTypes.has(owner))
      )
        return 'host link endpoint';
      continue;
    }
    if (name === 'id') {
      if (
        nativeNodeIdentities.has(symbol) ||
        owners.some((owner) => nativeNodeIdentities.has(owner))
      )
        return 'host node identity';
      continue;
    }
    if (name === 'getLink') {
      if (
        owners.includes('ComfyGraph') ||
        (!property &&
          (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
      )
        return 'host graph hook';
    } else if (symbol === 'ComfyEditorCanvas' || owners.includes('ComfyEditorCanvas')) {
      return 'host editor canvas';
    } else if (
      name === 'subgraph' &&
      (nativeSubgraphNodes.has(symbol) || owners.some((owner) => nativeSubgraphNodes.has(owner)))
    ) {
      return 'host node attachment';
    }
  }
  return null;
}
