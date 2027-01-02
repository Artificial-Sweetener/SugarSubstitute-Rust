//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026 - 2027  Artificial Sweetener and contributors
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
/** Join a rejection, a live execution error and an offline job record to the originating script. */
import { backendFailure } from '../../core/BackendFailure.js';
import { comfyErrorDetails, comfyTraceback } from '../../core/ComfyErrorDetails.js';
import { comfyHistoryFailure } from '../../core/ComfyPromptHistory.js';
import { isRecord } from '../../types/common.js';
import { SceneFailureReports } from '../application/SceneFailureReports.js';
import { promptId } from '../domain/ExecutionIdentity.js';
import { comfyEventDetail } from './ComfyExecutionEventDecoder.js';
import { queuedScene } from './ComfyWorkflowScenePrompts.js';
import { ComfySceneErrorPresentation } from './ComfySceneErrorPresentation.js';
/** Take display text only, keeping the user's prompt and node inputs out of the report. */
function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}
/** Keep the node identity and traceback available independently of cause grouping. */
function executionProblem(detail) {
    const error = isRecord(detail) ? detail : {};
    const node = typeof error.node_id === 'number' || typeof error.node_id === 'string'
        ? 'Node ' + String(error.node_id)
        : '';
    return {
        message: text(error.exception_message) ||
            text(error.message) ||
            'ComfyUI did not provide an error message.',
        kind: text(error.exception_type),
        node: text(error.node_type),
        trace: [node, ...comfyTraceback(error)].filter(Boolean).join('\n'),
    };
}
/** Prefer the server explanation over ComfyUI's generic prompt error message. */
function submissionProblem(error) {
    const response = isRecord(error) && isRecord(error.response) ? error.response : null;
    const failure = backendFailure(response);
    const validation = comfyErrorDetails(null, null, response?.node_errors);
    return {
        message: failure.message ||
            (error instanceof Error ? error.message : text(error)) ||
            'Check the queue for details.',
        kind: '',
        node: '',
        trace: [failure.detail, ...validation].filter(Boolean).join('\n'),
    };
}
/** Keep submission attribution local to the short interval before the run registry takes over. */
export class ComfySceneFailures {
    runs;
    presses;
    logger;
    host;
    #sending = new Map();
    #presentation;
    #reports;
    #disposed = false;
    /** Report presentation problems separately so they cannot change a job's disposition. */
    constructor(runs, presses, logger, host) {
        this.runs = runs;
        this.presses = presses;
        this.logger = logger;
        this.host = host;
        this.#presentation = new ComfySceneErrorPresentation(() => presses.reportedError, (id, detail) => this.#report(id, detail));
        this.#reports = new SceneFailureReports((report) => host?.notices.show(report, () => this.#reports.dismiss(report)));
    }
    /** Take ownership only in a runtime with a visible notification surface. */
    install() {
        if (this.host)
            this.#presentation.install(this.host.document);
    }
    /** Preserve the distinction between one selected scene and the entire script. */
    planned(payloads) {
        const member = queuedScene(payloads[0]);
        if (!member)
            return;
        this.#reports.planned(member.run, payloads.length);
        this.#presentation.watchQueue();
    }
    /** A WebSocket failure may be delivered while the corresponding HTTP request is still open. */
    sending(payload, id) {
        if (!this.host || this.#disposed)
            return;
        const member = queuedScene(payload);
        if (!member)
            return;
        const key = promptId(id);
        this.#sending.set(key, member);
        return () => {
            this.#sending.delete(key);
        };
    }
    /** Present the confirmed count even if the host cannot tell whether its last job was accepted. */
    submissionFailed({ confirmed, total, cause: error, payload, attempted, }) {
        if (!this.host || this.#disposed)
            return;
        const member = queuedScene(payload);
        if (!member)
            return;
        try {
            this.#reports.stopped(attempted ? member : { run: member.run }, confirmed, total, submissionProblem(error));
            this.presses.reported(error);
        }
        catch (cause) {
            this.logger.error('SugarCubes could not show the scene submission failure.', {
                cause,
                error,
            });
        }
    }
    /** Attribute an execution failure without consulting the page's current workflow. */
    execution(id, status, event) {
        if (status === 'error')
            this.#presentation.claim(id, comfyEventDetail(event));
        else if (this.#scene(id))
            this.#presentation.handled(id);
    }
    /** Read the diagnostic from the already requested record without another network call. */
    recovered(id, status, entry) {
        if (status === 'error')
            this.#presentation.claim(id, comfyHistoryFailure(entry, id.slice('prompt:'.length)));
        else if (this.#scene(id))
            this.#presentation.handled(id);
    }
    /** A scene is either awaiting its receipt or already in the shared workflow registry. */
    #scene(id) {
        return this.runs.read(id)?.scene ?? this.#sending.get(id);
    }
    /** Only silence the matching host action after our notice owns this exact job. */
    #report(id, detail) {
        if (!this.host || this.#disposed)
            return false;
        const member = this.#scene(id);
        if (!member)
            return false;
        try {
            this.#reports.failed(member, id.slice('prompt:'.length), executionProblem(detail));
            return true;
        }
        catch (error) {
            this.logger.error('SugarCubes could not show the failed scene.', { id, error });
            return false;
        }
    }
    /** Retire all controls, presentation actions and unconfirmed associations with this runtime. */
    dispose() {
        this.#disposed = true;
        this.#presentation.dispose();
        this.#sending.clear();
        this.#reports.dispose();
        this.host?.notices.dispose();
    }
}
