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
/** Read and update the graph documents held by Comfy's workflow change tracker. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import { checkedWorkflowTracker } from './ComfyTrackedWorkflow.js';

const serializedDocuments = new WeakMap<object, { text: string; graph: UnknownRecord | null }>();

/** A stored Comfy graph is a record. Missing or unreadable content awaits the host document. */
export function parseComfyWorkflowDocument(text: unknown): UnknownRecord | null {
  if (typeof text !== 'string') return null;
  try {
    const graph: unknown = JSON.parse(text);
    return isRecord(graph) && !Array.isArray(graph) ? graph : null;
  } catch {
    return null;
  }
}

/** The inactive document comes from its tracker, or the content Comfy loaded for that tab. */
export function storedComfyWorkflowDocument(workflow: unknown): UnknownRecord | null {
  if (!isRecord(workflow)) return null;
  const tracker = checkedWorkflowTracker(workflow);
  const graph = tracker ? comfyTrackedGraph(tracker) : null;
  if (isRecord(graph) && !Array.isArray(graph)) return graph;
  const text = workflow.content;
  if (typeof text !== 'string') return null;
  const cached = serializedDocuments.get(workflow);
  if (cached?.text === text) return cached.graph;
  const content = parseComfyWorkflowDocument(text);
  serializedDocuments.set(workflow, { text, graph: content });
  return content;
}

/** The saved baseline is the tracker's original graph, with Comfy's file bytes as fallback. */
export function savedComfyWorkflowBaseline(workflow: UnknownRecord): UnknownRecord | null {
  const baseline = comfyTrackedBaseline(checkedWorkflowTracker(workflow));
  return isRecord(baseline) && !Array.isArray(baseline)
    ? baseline
    : parseComfyWorkflowDocument(workflow.originalContent);
}

/** Restore the original baseline after Comfy configures a graph and takes it as its own baseline. */
export function restoreComfyWorkflowBaseline(
  workflow: UnknownRecord,
  graph: UnknownRecord,
  dirty: boolean,
): boolean {
  const tracker = checkedWorkflowTracker(workflow);
  if (!tracker) return false;
  setComfyTrackedBaseline(tracker, graph);
  workflow.isModified = dirty;
  return true;
}

interface TrackedDocument extends UnknownRecord {
  activeState?: unknown;
  initialState?: unknown;
  ds?: unknown;
}

/** Read the current graph from the required native tracker, preserving object identity. */
export function comfyTrackedGraph(tracker: TrackedDocument): unknown {
  return tracker.activeState;
}

/** Replace the graph object without modifying the original document used for dirty comparison. */
export function setComfyTrackedGraph(tracker: TrackedDocument, graph: unknown): void {
  tracker.activeState = graph;
}

/** Read the baseline used by Comfy's dirty comparison. */
export function comfyTrackedBaseline(tracker: TrackedDocument | null): unknown {
  return tracker?.initialState;
}

/** Set the saved baseline after restoring the tab's current document. */
export function setComfyTrackedBaseline(tracker: TrackedDocument, baseline: unknown): void {
  tracker.initialState = baseline;
}

/** Read the inactive tab's stored viewport without accessing the active canvas. */
export function comfyTrackedViewport(tracker: TrackedDocument | null): unknown {
  return tracker?.ds;
}

/** Restore an inactive tab's graph and its stored viewport in native assignment order. */
export function restoreInactiveComfyDocument(
  tracker: TrackedDocument,
  graph: unknown,
  view: unknown,
): void {
  setComfyTrackedGraph(tracker, graph);
  tracker.ds = view;
}
