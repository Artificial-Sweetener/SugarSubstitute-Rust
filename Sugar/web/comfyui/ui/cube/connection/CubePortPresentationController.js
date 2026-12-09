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
import { collectAttractions, interpolate, normalizeAnchor, resolvePortTargets, resolvePresentationOrigin, sameAnchor, } from './CubePortLaneAllocation.js';
const DEFAULT_DURATION_MS = 180;
/**
 * Own renderer-neutral animated port positions and temporary visual ordering.
 *
 * Canonical slot indices remain the map keys. Only local presentation Y values
 * transition, so serialization and native prompt topology never observe swaps.
 */
export class CubePortPresentationController {
    #presentations = new Map();
    #now;
    #requestFrame;
    #invalidate;
    #durationMs;
    #subscribers = new Map();
    #matches = [];
    #framePending = false;
    /** Bind animation timing and the host repaint seam. */
    constructor(options = {}) {
        this.#now = options.now ?? (() => globalThis.performance?.now?.() ?? Date.now());
        this.#requestFrame =
            options.requestFrame ?? ((callback) => globalThis.requestAnimationFrame?.(callback) ?? null);
        this.#invalidate = options.invalidate ?? (() => undefined);
        this.#durationMs = Math.max(1, options.durationMs ?? DEFAULT_DURATION_MS);
    }
    /** Register stable local anchors measured by either Comfy renderer. */
    register(node, direction, anchors) {
        const presentation = this.#presentations.get(node) ?? {
            input: new Map(),
            output: new Map(),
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
                if (sameAnchor(existing, normalized))
                    continue;
                const currentY = interpolate(existing, now, this.#durationMs);
                Object.assign(existing, normalized, {
                    currentY,
                    fromY: currentY,
                    targetY: normalized.defaultY,
                    startedAt: now,
                });
                anchorsChanged = true;
            }
            else {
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
        if (anchorsChanged)
            this.#reconcileTargets(now);
    }
    /** Bind the renderer's authoritative graph-space node origin without DOM reads per frame. */
    registerOrigin(node, resolveOriginY) {
        const existing = this.#presentations.get(node);
        if (existing?.resolveOriginY === resolveOriginY)
            return;
        const presentation = existing ?? {
            input: new Map(),
            output: new Map(),
            resolveOriginY,
        };
        presentation.resolveOriginY = resolveOriginY;
        this.#presentations.set(node, presentation);
        this.#reconcileTargets(this.#now());
    }
    /** Remove all transient geometry for a Cube that left the presentation. */
    release(node) {
        this.#presentations.delete(node);
        this.#subscribers.delete(node);
    }
    /** Subscribe one mounted renderer host only to transitions for its Cube. */
    subscribe(node, listener) {
        const listeners = this.#subscribers.get(node) ?? new Set();
        this.#subscribers.set(node, listeners);
        listeners.add(listener);
        return () => {
            listeners.delete(listener);
            if (!listeners.size)
                this.#subscribers.delete(node);
        };
    }
    /** Replace the authoritative proximity set used by every rendered boundary. */
    updateMatches(matches) {
        this.#matches = [...matches];
        this.#reconcileTargets(this.#now());
    }
    /** Resolve one current local Y without mutating the canonical slot index. */
    resolveLocalY(node, direction, index) {
        const port = this.#presentations.get(node)?.[direction].get(index);
        if (!port)
            return null;
        const currentY = interpolate(port, this.#now(), this.#durationMs);
        port.currentY = currentY;
        return currentY;
    }
    /** Report whether one Cube still has an in-flight magnetic transition. */
    isAnimating(node) {
        return this.#nodeHasActiveTransition(node, this.#now());
    }
    /** Resolve stable graph geometry for matching without animation feedback. */
    resolveDefaultGraphPosition(node, direction, index, fallback) {
        const port = this.#presentations.get(node)?.[direction].get(index);
        if (!port)
            return fallback;
        return [fallback[0], this.#resolveOriginY(node) + port.defaultY];
    }
    /** Resolve the settled target used for matching without animation feedback. */
    resolveMatchingGraphPosition(node, direction, index, fallback) {
        const port = this.#presentations.get(node)?.[direction].get(index);
        if (!port)
            return fallback;
        return [fallback[0], this.#resolveOriginY(node) + port.targetY];
    }
    /** Resolve the authoritative rendered graph position for guides and hit targets. */
    resolveGraphPosition(node, direction, index, fallback) {
        const localY = this.resolveLocalY(node, direction, index);
        return localY === null ? fallback : [fallback[0], this.#resolveOriginY(node) + localY];
    }
    /** Return no persisted state because magnetic presentation is intentionally ephemeral. */
    serialize() {
        return {};
    }
    /** Recompute visual lanes from stable anchors and the current match set. */
    #reconcileTargets(now) {
        const attractions = collectAttractions(this.#matches, this.#presentations);
        let changed = false;
        const changedNodes = new Set();
        for (const [node, presentation] of this.#presentations) {
            for (const direction of ['input', 'output']) {
                const ports = [...presentation[direction].values()];
                const targets = resolvePortTargets(ports, attractions.get(node)?.[direction] ?? [], resolvePresentationOrigin(node, presentation), direction);
                for (const port of ports) {
                    const currentY = interpolate(port, now, this.#durationMs);
                    const targetY = targets.get(port.index) ?? port.defaultY;
                    if (Math.abs(targetY - port.targetY) < 0.01)
                        continue;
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
            if (this.#hasActiveTransition(now))
                this.#scheduleFrame();
            return;
        }
        this.#invalidate();
        for (const node of changedNodes)
            this.#notify(node);
        this.#scheduleFrame();
    }
    /** Resolve the current renderer-owned graph origin with a native-node fallback. */
    #resolveOriginY(node) {
        const presentation = this.#presentations.get(node);
        return presentation
            ? resolvePresentationOrigin(node, presentation)
            : comfyNodeCoordinateOrZero(node, 1);
    }
    /** Drive repaints only while at least one transition remains active. */
    #scheduleFrame() {
        if (this.#framePending)
            return;
        this.#framePending = true;
        const scheduled = this.#requestFrame(() => {
            this.#framePending = false;
            const now = this.#now();
            this.#invalidate();
            for (const node of this.#presentations.keys()) {
                if (this.#advanceNode(node, now))
                    this.#notify(node);
            }
            if (this.#hasActiveTransition(now))
                this.#scheduleFrame();
        });
        if (scheduled === null)
            this.#framePending = false;
    }
    /** Check active transitions without allocating draw-loop state. */
    #hasActiveTransition(now) {
        for (const node of this.#presentations.keys()) {
            if (this.#nodeHasActiveTransition(node, now))
                return true;
        }
        return false;
    }
    /** Check one Cube without waking unrelated DOM boundary hosts. */
    #nodeHasActiveTransition(node, now) {
        const presentation = this.#presentations.get(node);
        if (!presentation)
            return false;
        for (const direction of ['input', 'output']) {
            for (const port of presentation[direction].values()) {
                if (Math.abs(port.targetY - port.fromY) >= 0.01 &&
                    now - port.startedAt < this.#durationMs) {
                    return true;
                }
            }
        }
        return false;
    }
    /** Advance current values and emit one final exact frame when motion settles. */
    #advanceNode(node, now) {
        const presentation = this.#presentations.get(node);
        if (!presentation)
            return false;
        let changed = false;
        for (const direction of ['input', 'output']) {
            for (const port of presentation[direction].values()) {
                if (Math.abs(port.targetY - port.fromY) < 0.01)
                    continue;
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
    #notify(node) {
        for (const listener of this.#subscribers.get(node) ?? [])
            listener();
    }
}
