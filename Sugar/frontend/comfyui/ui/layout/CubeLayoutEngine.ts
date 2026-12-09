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
/** Place an ordered row of Cubes and compute the moves an insertion, swap or replacement needs. */

import { isRecord } from '../types/common.js';
import type { Vec2 } from '../types/common.js';
import type { GraphId } from '../types/graph.js';
import { normalizeLayoutBounds, readLayoutNumber, type LayoutEntry } from './CubeLayoutEntries.js';
import type { MoveDelta } from './CubeMover.js';

export interface LayoutPlacement {
  instanceId: string;
  x: number;
  y: number;
}

export interface LayoutPoint {
  x: number;
  y: number;
}

export interface SwapLayoutOptions {
  origin?: readonly number[] | null;
  minGap?: unknown;
  gap?: unknown;
  gaps?: readonly unknown[] | null;
}

function resolveEntry(
  order: readonly LayoutEntry[],
  value: LayoutEntry | GraphId | null | undefined,
): LayoutEntry | null {
  if (!value) {
    return null;
  }
  if (typeof value === 'object' && value.instanceId) {
    return value;
  }
  const id = String(value);
  return (order || []).find((entry) => entry?.instanceId === id) || null;
}

/**
 * Lay out from order.
 */
export function layoutFromOrder(
  order: readonly LayoutEntry[] | null | undefined,
  origin: readonly unknown[] | null | undefined,
  gap: unknown,
): LayoutPlacement[] {
  const entries = Array.isArray(order) ? order : [];
  const baseX = readLayoutNumber(origin?.[0], 0);
  const baseY = readLayoutNumber(origin?.[1], 0);
  const spacing = readLayoutNumber(gap, 0);
  const placements: LayoutPlacement[] = [];
  let cursorX = baseX;
  for (const entry of entries) {
    const bounds = normalizeLayoutBounds(entry?.bounds);
    const width = bounds ? bounds.w : 0;
    if (entry?.instanceId) {
      placements.push({ instanceId: entry.instanceId, x: cursorX, y: baseY });
    }
    cursorX += width + spacing;
  }
  return placements;
}

function resolveLayoutOrigin(order: readonly LayoutEntry[]): Vec2 {
  let minX = Infinity;
  let minY = Infinity;
  for (const entry of order || []) {
    const bounds = normalizeLayoutBounds(entry?.bounds);
    if (!bounds) {
      continue;
    }
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return [0, 0];
  }
  return [minX, minY];
}

function buildGapSequence(
  order: readonly LayoutEntry[],
  minGap: unknown,
  gapValue: unknown,
  gaps: readonly unknown[] | null | undefined,
): number[] {
  const resolvedMinGap = readLayoutNumber(minGap, 0);
  if (Array.isArray(gaps) && gaps.length) {
    return gaps.map((value) => Math.max(resolvedMinGap, readLayoutNumber(value, resolvedMinGap)));
  }
  if (typeof gapValue === 'number' && Number.isFinite(gapValue)) {
    return Array(Math.max(0, (order?.length || 0) - 1)).fill(Math.max(resolvedMinGap, gapValue));
  }
  const sequence: number[] = [];
  for (let idx = 0; idx < (order?.length || 0) - 1; idx += 1) {
    const current = normalizeLayoutBounds(order[idx]?.bounds);
    const next = normalizeLayoutBounds(order[idx + 1]?.bounds);
    if (!current || !next) {
      sequence.push(resolvedMinGap);
      continue;
    }
    const spacing = next.x - (current.x + current.w);
    const resolved = Number.isFinite(spacing) ? spacing : resolvedMinGap;
    sequence.push(Math.max(resolvedMinGap, resolved));
  }
  return sequence;
}

function layoutFromOrderWithGaps(
  order: readonly LayoutEntry[],
  origin: readonly unknown[] | null,
  gaps: readonly unknown[],
  minGap: unknown,
): LayoutPlacement[] {
  const entries = Array.isArray(order) ? order : [];
  const base = Array.isArray(origin) ? origin : resolveLayoutOrigin(entries);
  const baseX = readLayoutNumber(base?.[0], 0);
  const baseY = readLayoutNumber(base?.[1], 0);
  const resolvedMinGap = readLayoutNumber(minGap, 0);
  const placements: LayoutPlacement[] = [];
  let cursorX = baseX;
  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx];
    const bounds = normalizeLayoutBounds(entry?.bounds);
    const width = bounds ? bounds.w : 0;
    if (entry?.instanceId) {
      placements.push({ instanceId: entry.instanceId, x: cursorX, y: baseY });
    }
    const spacing = idx < entries.length - 1 ? gaps?.[idx] : 0;
    cursorX += width + Math.max(resolvedMinGap, readLayoutNumber(spacing, resolvedMinGap));
  }
  return placements;
}

/**
 * Insert between.
 */
export function insertBetween(
  order: readonly LayoutEntry[] | null | undefined,
  _leftId: LayoutEntry | GraphId | null | undefined,
  rightId: LayoutEntry | GraphId | null | undefined,
  newBounds: unknown,
  gap: unknown,
): Map<string, MoveDelta> {
  const entries = Array.isArray(order) ? order : [];
  const target = resolveEntry(entries, rightId);
  const shift =
    readLayoutNumber(isRecord(newBounds) ? newBounds.w : undefined, 0) + readLayoutNumber(gap, 0);
  const moves = new Map<string, MoveDelta>();
  if (!target || !shift) {
    return moves;
  }
  const targetBounds = normalizeLayoutBounds(target.bounds);
  if (!targetBounds) {
    return moves;
  }
  for (const entry of entries) {
    const bounds = normalizeLayoutBounds(entry?.bounds);
    if (!bounds || !entry?.instanceId) {
      continue;
    }
    if (bounds.x >= targetBounds.x) {
      moves.set(entry.instanceId, { dx: shift, dy: 0 });
    }
  }
  return moves;
}

/**
 * Insert before.
 */
export function insertBefore(
  order: readonly LayoutEntry[] | null | undefined,
  targetId: LayoutEntry | GraphId | null | undefined,
  newBounds: unknown,
  gap: unknown,
): Map<string, MoveDelta> {
  return insertBetween(order, null, targetId, newBounds, gap);
}

/**
 * Append after.
 */
export function appendAfter(
  order: readonly LayoutEntry[] | null | undefined,
  lastId: LayoutEntry | GraphId | null | undefined,
  _newBounds: unknown,
  gap: unknown,
): LayoutPoint {
  const entries = Array.isArray(order) ? order : [];
  const lastEntry = resolveEntry(entries, lastId);
  const lastBounds = normalizeLayoutBounds(lastEntry?.bounds);
  const spacing = readLayoutNumber(gap, 0);
  if (!lastBounds) {
    return { x: spacing, y: 0 };
  }
  return { x: lastBounds.x + lastBounds.w + spacing, y: lastBounds.y };
}

/**
 * Swap order.
 */
export function swapOrder(
  order: readonly LayoutEntry[] | null | undefined,
  aId: LayoutEntry | GraphId | null | undefined,
  bId: LayoutEntry | GraphId | null | undefined,
  options: SwapLayoutOptions = {},
): LayoutPlacement[] {
  const entries = Array.isArray(order) ? order.slice() : [];
  const resolvedOrigin = Array.isArray(options?.origin) ? options.origin : null;
  const resolvedMinGap = readLayoutNumber(options?.minGap, 0);
  const gapSequence = buildGapSequence(entries, resolvedMinGap, options?.gap, options?.gaps);
  const aEntry = resolveEntry(entries, aId);
  const bEntry = resolveEntry(entries, bId);
  if (!aEntry || !bEntry) {
    return [];
  }
  const idxA = entries.indexOf(aEntry);
  const idxB = entries.indexOf(bEntry);
  if (idxA < 0 || idxB < 0 || idxA === idxB) {
    return [];
  }
  [entries[idxA], entries[idxB]] = [entries[idxB], entries[idxA]];
  return layoutFromOrderWithGaps(entries, resolvedOrigin, gapSequence, resolvedMinGap);
}

/**
 * Replace cube.
 */
export function replaceCube(
  order: readonly LayoutEntry[] | null | undefined,
  targetId: LayoutEntry | GraphId | null | undefined,
  newBounds: unknown,
  _gap: unknown,
): Map<string, MoveDelta> {
  const entries = Array.isArray(order) ? order : [];
  const target = resolveEntry(entries, targetId);
  const targetBounds = normalizeLayoutBounds(target?.bounds);
  const moves = new Map<string, MoveDelta>();
  if (!target || !targetBounds) {
    return moves;
  }
  const delta =
    readLayoutNumber(isRecord(newBounds) ? newBounds.w : undefined, targetBounds.w) -
    targetBounds.w;
  if (!delta) {
    return moves;
  }
  for (const entry of entries) {
    if (!entry?.instanceId || entry.instanceId === target.instanceId) {
      continue;
    }
    const bounds = normalizeLayoutBounds(entry.bounds);
    if (!bounds) {
      continue;
    }
    if (delta > 0 && bounds.x > targetBounds.x) {
      moves.set(entry.instanceId, { dx: delta, dy: 0 });
    }
    if (delta < 0 && bounds.x < targetBounds.x) {
      moves.set(entry.instanceId, { dx: delta, dy: 0 });
    }
  }
  return moves;
}
