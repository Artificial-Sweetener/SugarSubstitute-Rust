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
/** Access the ordered boundary definitions on the live LiteGraph subgraph. */
import type { UnknownRecord } from '../types/common.js';

interface NativeSubgraphPortFields {
  name?: unknown;
  type?: unknown;
}

export interface NativeSubgraphPortDefinition extends NativeSubgraphPortFields {
  name: string;
  type: string;
}

/** Read a boundary definition shared by serialization, preview captions and workflow bindings. */
export function comfySubgraphPortName<Port extends NativeSubgraphPortFields>(
  port: Port,
): Port['name'] {
  return port.name;
}

/** Thumbnail labels reread a string-valued definition when constructing the breadcrumb. */
export function hasTextComfySubgraphPortName<Port extends NativeSubgraphPortFields>(
  port: Port,
): port is Port & { name: string } {
  return typeof port.name === 'string';
}

/** A Cube output may exist on just one side of a partially constructed boundary. */
export function optionalComfySubgraphPortName<Port extends NativeSubgraphPortFields>(
  port: Port | null | undefined,
): Port['name'] | undefined {
  return port?.name;
}

/** A missing native data type allows the enclosing node to supply its live type. */
export function optionalComfySubgraphPortType<Port extends NativeSubgraphPortFields>(
  port: Port | null | undefined,
): Port['type'] | undefined {
  return port?.type;
}

/** Synchronize the stored boundary before updating the enclosing node socket. */
export function synchronizeComfySubgraphPortName(
  port: NativeSubgraphPortDefinition,
  name: string,
): boolean {
  if (port.name === name) return false;
  port.name = name;
  return true;
}

interface NativeSubgraphPorts {
  inputs?: unknown;
  outputs?: unknown;
}

/** Retain input definitions, their order and the current host collection identity. */
export function comfySubgraphInputs<Graph extends NativeSubgraphPorts>(
  graph: Graph,
): Graph['inputs'] {
  return graph.inputs;
}

/** Read output definitions independently of the connections on the enclosing node. */
export function comfySubgraphOutputs<Graph extends NativeSubgraphPorts>(
  graph: Graph,
): Graph['outputs'] {
  return graph.outputs;
}

/** Check only the current graph's input collection. */
export function hasComfySubgraphInputs(graph: NativeSubgraphPorts): boolean {
  return Array.isArray(comfySubgraphInputs(graph));
}

/** Check only the current graph's output collection. */
export function hasComfySubgraphOutputs(graph: NativeSubgraphPorts): boolean {
  return Array.isArray(comfySubgraphOutputs(graph));
}

/** Test both collections on an already acquired graph in native access order. */
export function hasComfySubgraphPorts(graph: UnknownRecord): boolean {
  return hasComfySubgraphInputs(graph) && hasComfySubgraphOutputs(graph);
}
