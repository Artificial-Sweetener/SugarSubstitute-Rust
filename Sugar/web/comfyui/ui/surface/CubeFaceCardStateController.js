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
/** Own reveal and activation transitions for optional Cube-face cards. */
import { comfyNodeMode, setComfyNodeMode, comfyExecutionMode, } from '../graph/ComfyNodeExecutionMode.js';
import { comfyNodeIdText } from '../graph/ComfyNodeIdentity.js';
import { resolveCubeFaceRevealDecision } from './CubeFaceRevealPolicy.js';
/** Persist one reveal override while retaining its independent activation choice. */
export function setCubeFaceCardRevealed(state, node, revealed) {
    const nodeId = comfyNodeIdText(node);
    const current = state.cards[nodeId];
    const decision = resolveCubeFaceRevealDecision(node, current);
    if (!decision.revealable)
        return;
    const activeMode = resolveActiveMode(node, current?.activeMode);
    state.cards[nodeId] = {
        authoredBypass: true,
        revealed,
        enabledOverride: decision.enabledChoice,
        activeMode,
    };
    setComfyNodeMode(node, revealed && decision.enabledChoice ? activeMode : comfyExecutionMode.bypass);
}
/** Change execution while retaining the policy-owned reveal state. */
export function setCubeFaceNodeEnabled(state, node, enabled) {
    const nodeId = comfyNodeIdText(node);
    const current = state.cards[nodeId];
    const decision = resolveCubeFaceRevealDecision(node, current);
    const activeMode = resolveActiveMode(node, current?.activeMode);
    state.cards[nodeId] = {
        authoredBypass: decision.authoredBypass,
        revealed: decision.revealed,
        enabledOverride: enabled,
        activeMode,
    };
    setComfyNodeMode(node, enabled && decision.visible ? activeMode : comfyExecutionMode.bypass);
}
/** Copy a linked node's execution choice while preserving this face's independent reveal state. */
export function setCubeFaceNodeExecutionMode(state, node, mode) {
    if (!Number.isInteger(mode) || mode < 0)
        throw new RangeError('Invalid native node execution mode.');
    const nodeId = comfyNodeIdText(node);
    const current = state.cards[nodeId];
    const decision = resolveCubeFaceRevealDecision(node, current);
    const activeMode = mode === comfyExecutionMode.bypass ? resolveActiveMode(node, current?.activeMode) : mode;
    state.cards[nodeId] = {
        authoredBypass: decision.authoredBypass,
        revealed: decision.revealed,
        enabledOverride: mode !== comfyExecutionMode.bypass,
        activeMode,
    };
    setComfyNodeMode(node, mode !== comfyExecutionMode.bypass && decision.visible ? activeMode : comfyExecutionMode.bypass);
}
/** Retain the last executable mode while a reveal or activation policy bypasses the node. */
function resolveActiveMode(node, persistedMode) {
    const currentMode = finiteNodeMode(comfyNodeMode(node));
    return currentMode !== comfyExecutionMode.bypass ? currentMode : (persistedMode ?? 0);
}
/** Narrow dynamic LiteGraph modes to finite integer state. */
function finiteNodeMode(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : 0;
}
