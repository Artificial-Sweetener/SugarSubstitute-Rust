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
/** Animate transient Cube boundary ports while preserving canonical graph slots. */

import { comfyNodeCoordinateOrZero } from '../../graph/ComfyNodePosition.js';
import type {
  ProximityMatch,
  ProximityMatchSink,
} from '../../overlays/proximity/ProximityModel.js';
import type { Vec2 } from '../../types/common.js';
import type { ComfyNode } from '../../types/graph.js';
import {
  collectAttractions,
  interpolate,
  normalizeAnchor,
  resolvePortTargets,
  resolvePresentationOrigin,
  sameAnchor,
  type CubePortAnchor,
  type CubePortDirection,
  type NodePresentation,
  type PortTransition,
} from './CubePortLaneAllocation.js';

export interface CubePortPresentationControllerOptions {
  now?: () => number;
  requestFrame?: (callback: FrameRequestCallback) => number | null;
  invalidate?: () => void;
  durationMs?: number;
}

const DEFAULT_DURATION_MS = 180;

/**
 * Own renderer-neutral animated port positions and temporary visual ordering.
 *
 * Canonical slot indices remain the map keys. Only local presentation Y values
 * transition, so serialization and native prompt topology never observe swaps.
 */
export class CubePortPresentationController implements ProximityMatchSink {
  readonly #presentations = new Map<ComfyNode, NodePresentation>();
  readonly #now: () => number;
  readonly #requestFrame: (callback: FrameRequestCallback) => number | null;
  readonly #invalidate: () => void;
  readonly #durationMs: number;
  readonly #subscribers = new Map<ComfyNode, Set<() => void>>();
  #matches: readonly ProximityMatch[] = [];
  #framePending = false;

  /** Bind animation timing and the host repaint seam. */
  constructor(options: CubePortPresentationControllerOptions = {}) {
    this.#now = options.now ?? (() => globalThis.performance?.now?.() ?? Date.now());
    this.#requestFrame =
      options.requestFrame ?? ((callback) => globalThis.requestAnimationFrame?.(callback) ?? null);
    this.#invalidate = options.invalidate ?? (() => undefined);
    this.#durationMs = Math.max(1, options.durationMs ?? DEFAULT_DURATION_MS);
  }

  /** Register stable local anchors measured by either Comfy renderer. */
  register(
    node: ComfyNode,
    direction: CubePortDirection,
    anchors: readonly CubePortAnchor[],
  ): void {
    const presentation = this.#presentations.get(node) ?? {
      input: new Map<number, PortTransition>(),
      output: new Map<number, PortTransition>(),
      resolveOriginY: () => comfyNodeCoordinateOrZero(node, 1),
    };
    this.#presentations.set(node, presentation);
    const ports = presentation[direction];
    const currentIndices = new Set(anchors.map((anchor) => anchor.index));
    let anchorsChanged = false;
    for (const index of [...ports.keys()]) {
      if (!currentIndices.has(index)) {
        ports.delete(index);
        anchorsChanged = true;
      }
    }
    const now = this.#now();
    for (const anchor of anchors) {
      const existing = ports.get(anchor.index);
      if (existing) {
        const normalized = normalizeAnchor(anchor);
        if (sameAnchor(existing, normalized)) continue;
        const currentY = interpolate(existing, now, this.#durationMs);
        Object.assign(existing, normalized, {
          currentY,
          fromY: currentY,
          targetY: normalized.defaultY,
          startedAt: now,
        });
        anchorsChanged = true;
      } else {
        const normalized = normalizeAnchor(anchor);
        ports.set(anchor.index, {
          ...normalized,
          currentY: normalized.defaultY,
          fromY: normalized.defaultY,
          targetY: normalized.defaultY,
          startedAt: now,
        });
        anchorsChanged = true;
      }
    }
    if (anchorsChanged) this.#reconcileTargets(now);
  }

  /** Bind the renderer's authoritative graph-space node origin without DOM reads per frame. */
  registerOrigin(node: ComfyNode, resolveOriginY: () => number): void {
    const existing = this.#presentations.get(node);
    if (existing?.resolveOriginY === resolveOriginY) return;
    const presentation = existing ?? {
      input: new Map<number, PortTransition>(),
      output: new Map<number, PortTransition>(),
      resolveOriginY,
    };
    presentation.resolveOriginY = resolveOriginY;
    this.#presentations.set(node, presentation);
    this.#reconcileTargets(this.#now());
  }

  /** Remove all transient geometry for a Cube that left the presentation. */
  release(node: ComfyNode): void {
    this.#presentations.delete(node);
    this.#subscribers.delete(node);
  }

  /** Subscribe one mounted renderer host only to transitions for its Cube. */
  subscribe(node: ComfyNode, listener: () => void): () => void {
    const listeners = this.#subscribers.get(node) ?? new Set<() => void>();
    this.#subscribers.set(node, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.#subscribers.delete(node);
    };
  }

  /** Replace the authoritative proximity set used by every rendered boundary. */
  updateMatches(matches: readonly ProximityMatch[]): void {
    this.#matches = [...matches];
    this.#reconcileTargets(this.#now());
  }

  /** Resolve one current local Y without mutating the canonical slot index. */
  resolveLocalY(node: ComfyNode, direction: CubePortDirection, index: number): number | null {
    const port = this.#presentations.get(node)?.[direction].get(index);
    if (!port) return null;
    const currentY = interpolate(port, this.#now(), this.#durationMs);
    port.currentY = currentY;
    return currentY;
  }

  /** Report whether one Cube still has an in-flight magnetic transition. */
  isAnimating(node: ComfyNode): boolean {
    return this.#nodeHasActiveTransition(node, this.#now());
  }

  /** Resolve stable graph geometry for matching without animation feedback. */
  resolveDefaultGraphPosition(
    node: ComfyNode,
    direction: CubePortDirection,
    index: number,
    fallback: Vec2,
  ): Vec2 {
    const port = this.#presentations.get(node)?.[direction].get(index);
    if (!port) return fallback;
    return [fallback[0], this.#resolveOriginY(node) + port.defaultY];
  }

  /** Resolve the settled target used for matching without animation feedback. */
  resolveMatchingGraphPosition(
    node: ComfyNode,
    direction: CubePortDirection,
    index: number,
    fallback: Vec2,
  ): Vec2 {
    const port = this.#presentations.get(node)?.[direction].get(index);
    if (!port) return fallback;
    return [fallback[0], this.#resolveOriginY(node) + port.targetY];
  }

  /** Resolve the authoritative rendered graph position for guides and hit targets. */
  resolveGraphPosition(
    node: ComfyNode,
    direction: CubePortDirection,
    index: number,
    fallback: Vec2,
  ): Vec2 {
    const localY = this.resolveLocalY(node, direction, index);
    return localY === null ? fallback : [fallback[0], this.#resolveOriginY(node) + localY];
  }

  /** Return no persisted state because magnetic presentation is intentionally ephemeral. */
  serialize(): Record<string, never> {
    return {};
  }

  /** Recompute visual lanes from stable anchors and the current match set. */
  #reconcileTargets(now: number): void {
    const attractions = collectAttractions(this.#matches, this.#presentations);
    let changed = false;
    const changedNodes = new Set<ComfyNode>();
    for (const [node, presentation] of this.#presentations) {
      for (const direction of ['input', 'output'] as const) {
        const ports = [...presentation[direction].values()];
        const targets = resolvePortTargets(
          ports,
          attractions.get(node)?.[direction] ?? [],
          resolvePresentationOrigin(node, presentation),
          direction,
        );
        for (const port of ports) {
          const currentY = interpolate(port, now, this.#durationMs);
          const targetY = targets.get(port.index) ?? port.defaultY;
          if (Math.abs(targetY - port.targetY) < 0.01) continue;
          port.currentY = currentY;
          port.fromY = currentY;
          port.targetY = targetY;
          port.startedAt = now;
          changed = true;
          changedNodes.add(node);
        }
      }
    }
    if (!changed) {
      if (this.#hasActiveTransition(now)) this.#scheduleFrame();
      return;
    }
    this.#invalidate();
    for (const node of changedNodes) this.#notify(node);
    this.#scheduleFrame();
  }

  /** Resolve the current renderer-owned graph origin with a native-node fallback. */
  #resolveOriginY(node: ComfyNode): number {
    const presentation = this.#presentations.get(node);
    return presentation
      ? resolvePresentationOrigin(node, presentation)
      : comfyNodeCoordinateOrZero(node, 1);
  }

  /** Drive repaints only while at least one transition remains active. */
  #scheduleFrame(): void {
    if (this.#framePending) return;
    this.#framePending = true;
    const scheduled = this.#requestFrame(() => {
      this.#framePending = false;
      const now = this.#now();
      this.#invalidate();
      for (const node of this.#presentations.keys()) {
        if (this.#advanceNode(node, now)) this.#notify(node);
      }
      if (this.#hasActiveTransition(now)) this.#scheduleFrame();
    });
    if (scheduled === null) this.#framePending = false;
  }

  /** Check active transitions without allocating draw-loop state. */
  #hasActiveTransition(now: number): boolean {
    for (const node of this.#presentations.keys()) {
      if (this.#nodeHasActiveTransition(node, now)) return true;
    }
    return false;
  }

  /** Check one Cube without waking unrelated DOM boundary hosts. */
  #nodeHasActiveTransition(node: ComfyNode, now: number): boolean {
    const presentation = this.#presentations.get(node);
    if (!presentation) return false;
    for (const direction of ['input', 'output'] as const) {
      for (const port of presentation[direction].values()) {
        if (
          Math.abs(port.targetY - port.fromY) >= 0.01 &&
          now - port.startedAt < this.#durationMs
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /** Advance current values and emit one final exact frame when motion settles. */
  #advanceNode(node: ComfyNode, now: number): boolean {
    const presentation = this.#presentations.get(node);
    if (!presentation) return false;
    let changed = false;
    for (const direction of ['input', 'output'] as const) {
      for (const port of presentation[direction].values()) {
        if (Math.abs(port.targetY - port.fromY) < 0.01) continue;
        const nextY = interpolate(port, now, this.#durationMs);
        changed = changed || Math.abs(nextY - port.currentY) >= 0.01;
        port.currentY = nextY;
        if (now - port.startedAt >= this.#durationMs) {
          port.currentY = port.targetY;
          port.fromY = port.targetY;
          port.startedAt = now;
          changed = true;
        }
      }
    }
    return changed;
  }

  /** Notify one mounted renderer boundary after its transient state changes. */
  #notify(node: ComfyNode): void {
    for (const listener of this.#subscribers.get(node) ?? []) listener();
  }
}
