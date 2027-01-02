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
/** Queue canonical Cube workflows through SugarCubes' authoritative backend. */
import { backendFailure } from '../../core/BackendFailure.js';
import { confirmComfyPrompt } from '../../core/ComfyPromptConfirmation.js';
import { acceptedComfyPromptId } from '../../core/ComfyQueuedPrompts.js';
import { randomUuid } from '../../core/RandomUuid.js';
import { isRecord } from '../../types/common.js';
/** Hand Cube runs to SugarCubes and answer as ComfyUI's own prompt route does. */
export class CubeExecutionApiClient {
    #api;
    #nextId;
    constructor(options) {
        this.#api = options.api;
        this.#nextId = options.nextId ?? randomUuid;
    }
    /**
     * Send one run under the transport's job ID, assigning one here for a standalone request.
     *
     * ComfyUI can queue a run whose reply never arrives. The id finds that run in ComfyUI's queue or
     * history, so it is accepted as it stands and never sent a second time.
     */
    async queue(request) {
        const id = request.queue.prompt_id ?? this.#nextId();
        let response;
        try {
            response = await this.#api.fetchApi('/sugarcubes/v2/executions/queue', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...request, queue: { ...request.queue, prompt_id: id } }),
            });
        }
        catch (cause) {
            return await confirmComfyPrompt(this.#api, id, cause);
        }
        const status = response.status ?? (response.ok === false ? 500 : 200);
        let payload;
        try {
            payload = await response.json();
        }
        catch (cause) {
            if (refuses(status))
                return refusal(null, status);
            return await confirmComfyPrompt(this.#api, id, cause);
        }
        if (response.ok !== false &&
            isRecord(payload) &&
            payload.accepted === true &&
            acceptedComfyPromptId(payload) !== null)
            return { status: 200, body: payload };
        const refused = refusal(payload, status);
        // Queueing is the backend's last step before it accepts, so a refusal queued nothing.
        if ((isRecord(payload) && payload.accepted === false) || refuses(status))
            return refused;
        return await confirmComfyPrompt(this.#api, id, new Error(refused.body.error.message));
    }
}
/** A client error says the request was turned away before anything was queued. */
function refuses(status) {
    return status >= 400 && status < 500;
}
/** Say why a run was turned away in the shape ComfyUI shows, from either backend error shape. */
function refusal(payload, status) {
    const { message, detail, fields } = backendFailure(payload);
    const kind = [fields.type, fields.code].find((value) => typeof value === 'string');
    return {
        status: refuses(status) ? status : 400,
        body: {
            error: {
                type: typeof kind === 'string' ? kind : 'sugarcubes_execution_refused',
                message: message || `ComfyUI refused this run (HTTP ${status}).`,
                details: detail,
            },
            node_errors: isRecord(payload) && isRecord(payload.node_errors) ? payload.node_errors : {},
        },
    };
}
