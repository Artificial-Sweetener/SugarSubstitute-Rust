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
/**
 * Bring the known jobs in line with what ComfyUI holds, when its events alone cannot.
 *
 * A job deleted from ComfyUI's queue produces no execution event, so its workflow would report a
 * waiting job forever. ComfyUI does report how many jobs remain for every client. When that count
 * is below the jobs known here, or falls by more than the known jobs that ended, the queue is read.
 * A restored workflow's jobs were accepted before this page was loaded, and whatever ComfyUI
 * reported about them meanwhile is gone, so taking them up reads the queue as well.
 *
 * A job the queue holds goes on as it stands there. One it does not hold is over: a job the history
 * records gives its outputs and its end from there, and one the history has no record of ended
 * without having run. A reply that cannot be read in full ends nothing.
 */
import { ComfyApiRequests } from '../../core/ComfyApiRequests.js';
import { comfyPromptHistoryEntry, } from '../../core/ComfyPromptHistory.js';
import { comfyQueueHoldings, comfySubmittedPrompt, } from '../../core/ComfyQueuedPrompts.js';
import { COMFY_PROMPT_QUEUE, comfyPromptHistoryPath } from '../../core/ComfyPromptQueueRoutes.js';
import { decodeComfyPromptSources } from './ComfyPromptSourceDecoder.js';
/** Read ComfyUI's queue only when a known job may be gone or a restored one is taken up. */
export class ComfyWorkflowQueueReconciler {
    options;
    /** Restored jobs that delivered before, until ComfyUI says whether they had more to deliver. */
    #delivered = new Map();
    /** Restored jobs whose sources are only those their receipts name. */
    #receipts = new Set();
    #reading = false;
    #follow = 'nothing';
    /** ComfyUI's latest count, beside the known jobs it was compared with. */
    #count = 0;
    #counted = new Set();
    /** The unreadable reply already reported, so a host that keeps sending it is reported once. */
    #reported = null;
    #api;
    /** Bind the run owners and the public Comfy transport. */
    constructor(options) {
        this.options = options;
        this.#api = new ComfyApiRequests(options.api);
    }
    /**
     * Take up the jobs a restored workflow left with ComfyUI and ask what became of them.
     *
     * A job that delivered nothing yet waits from now on. One that delivered is most likely over, so
     * nothing changes about it unless ComfyUI still knows it.
     */
    resume(jobs) {
        if (!jobs.length)
            return;
        for (const { promptId, submission, delivered } of jobs)
            if (delivered)
                this.#delivered.set(promptId, submission);
            else
                this.#takeUp(promptId, submission);
        if (this.#reading)
            this.#follow = 'read';
        else
            this.#read();
    }
    /** Receive ComfyUI's count of jobs still running or waiting, for every client. */
    remaining(count) {
        const known = this.#known();
        let ended = 0;
        for (const id of this.#counted)
            if (!known.has(id))
                ended++;
        // Other clients' jobs keep the count up, so a fall no known job accounts for is a loss too.
        const lost = count < this.#count - ended;
        this.#count = count;
        this.#counted.clear();
        for (const id of known)
            this.#counted.add(id);
        if (!lost && count >= known.size)
            return;
        if (!this.#reading)
            this.#read();
        else if (lost)
            this.#follow = 'read';
        else if (this.#follow === 'nothing')
            this.#follow = 'recount';
    }
    /** Reconcile once, then once more when a count reported meanwhile still calls for it. */
    #read() {
        this.#reading = true;
        this.#follow = 'nothing';
        void this.#reconcile()
            .catch((error) => {
            this.options.logger.error('SugarCubes queue reconciliation failed.', { error });
        })
            .finally(() => {
            this.#reading = false;
            const follow = this.#follow;
            this.#follow = 'nothing';
            // A loss reported during the read may postdate its reply; a shortfall may be settled by it.
            if (follow === 'read' || (follow === 'recount' && this.#count < this.#known().size))
                this.#read();
        });
    }
    /** Settle each job known before the read by what the queue, and then the history, hold of it. */
    async #reconcile() {
        const known = this.options.runs.outstanding().filter(unfinished);
        const delivered = [...this.#delivered];
        if (!known.length && !delivered.length)
            return;
        const holdings = comfyQueueHoldings(await this.#api.timedJson(COMFY_PROMPT_QUEUE));
        if (!holdings.recognized) {
            this.#report(`ComfyUI's queue reply was not recognized: ${holdings.reason}.`);
            return;
        }
        let recognized = true;
        for (const [promptId, submission] of delivered) {
            const held = holdings.jobs.get(comfyJobId(promptId));
            const history = held ? null : await this.#history(promptId);
            if (history?.kind === 'unrecognized') {
                recognized = false;
                continue;
            }
            this.#delivered.delete(promptId);
            if (history?.kind === 'absent')
                continue;
            this.#takeUp(promptId, submission);
            if (held)
                this.#held(promptId, held);
            else
                await this.#recorded(promptId, history?.entry.prompt);
        }
        for (const run of known) {
            const { promptId } = run;
            if (!this.#unchanged(run))
                continue;
            const held = holdings.jobs.get(comfyJobId(promptId));
            if (held) {
                this.#held(promptId, held);
                continue;
            }
            const history = await this.#history(promptId);
            if (history.kind === 'unrecognized')
                recognized = false;
            else if (this.#unchanged(run)) {
                // The count that led here already fell for this job.
                this.#counted.delete(promptId);
                if (history.kind === 'recorded')
                    await this.#recorded(promptId, history.entry.prompt);
                else {
                    this.#receipts.delete(promptId);
                    this.options.ingestor.terminal(promptId, 'cancelled');
                }
            }
        }
        if (recognized)
            this.#reported = null;
    }
    /** Follow a restored job again under the sources its receipt names. */
    #takeUp(promptId, submission) {
        this.#receipts.add(promptId);
        this.options.ingestor.resumed(submission, promptId);
    }
    /** Go on with a job the queue holds, which may have started without its notice arriving here. */
    #held(promptId, { running, row }) {
        this.#attribute(promptId, row);
        if (running && this.options.runs.read(promptId)?.status === 'queued')
            this.options.ingestor.started(promptId);
    }
    /** Finish a job that ran: what it delivered and how it ended is only in the history now. */
    async #recorded(promptId, row) {
        this.#attribute(promptId, row);
        this.options.ingestor.started(promptId);
        await this.options.recover(promptId);
    }
    /** Name a restored job's sources as its submission did, inner nodes with previews included. */
    #attribute(promptId, row) {
        if (!this.#receipts.delete(promptId))
            return;
        const submitted = comfySubmittedPrompt(row);
        if (submitted)
            this.options.runs.attribute(promptId, decodeComfyPromptSources(submitted));
    }
    /** Read what the history says about one job, reporting a reply that cannot be read. */
    async #history(promptId) {
        const id = comfyJobId(promptId);
        const history = comfyPromptHistoryEntry(await this.#api.timedJson(comfyPromptHistoryPath(id)), id);
        if (history.kind === 'unrecognized')
            this.#report("ComfyUI's history reply for a job it no longer holds was not recognized.");
        return history;
    }
    /** The known jobs ComfyUI's count includes. */
    #known() {
        return new Set(this.options.runs
            .outstanding()
            .filter(unfinished)
            .map((run) => run.promptId));
    }
    /**
     * Whether a run stands as it did when the read began.
     *
     * One that started or ended meanwhile is left to its own events, and a job accepted later under
     * the same id for another workflow is not this read's to end.
     */
    #unchanged({ promptId, session, status }) {
        const current = this.options.runs.read(promptId);
        return (current?.status === status &&
            current.session.sessionId === session.sessionId &&
            current.session.generation === session.generation);
    }
    /** Report a reply that could end nothing, once until ComfyUI answers readably again. */
    #report(reason) {
        if (this.#reported === reason)
            return;
        this.#reported = reason;
        this.options.logger.error('SugarCubes left its waiting jobs as they were.', { reason });
    }
}
/** Whether ComfyUI still has to finish a run. */
function unfinished({ status }) {
    return status === 'queued' || status === 'running';
}
/** The id ComfyUI knows a job by. */
function comfyJobId(promptId) {
    return promptId.slice('prompt:'.length);
}
