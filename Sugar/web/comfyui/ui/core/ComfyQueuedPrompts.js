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
 * Read the native /queue response, once for showing jobs and once for acting on their absence.
 *
 * A listing shows whatever rows it can read. A caller that ends a job because the queue no longer
 * holds it needs the whole reply, so the two readings share the row form and nothing else.
 */
import { isRecord } from '../types/common.js';
/** Visit running before pending, reading extra data only when a consumer requests it. */
export function* comfyQueuedPrompts(queue) {
    if (!isRecord(queue))
        return;
    for (const key of ['queue_running', 'queue_pending']) {
        const entries = Array.isArray(queue[key]) ? queue[key] : [];
        for (const entry of entries) {
            if (!isQueueRow(entry))
                continue;
            yield {
                id: entry[1],
                get extraData() {
                    return entry[3];
                },
            };
        }
    }
}
/**
 * Read every job the queue holds, for a caller that acts on a job being absent.
 *
 * One list or row that cannot be read makes the whole reply unrecognized: a job cannot be called
 * absent from a reply that may have left it out.
 */
export function comfyQueueHoldings(queue) {
    if (!isRecord(queue))
        return { recognized: false, reason: 'the reply is not an object' };
    const jobs = new Map();
    for (const key of ['queue_running', 'queue_pending']) {
        const entries = queue[key];
        if (!Array.isArray(entries))
            return { recognized: false, reason: `${key} is not a list` };
        for (const entry of entries) {
            if (!isQueueRow(entry))
                return { recognized: false, reason: `${key} holds a row without a job id` };
            jobs.set(entry[1], { running: key === 'queue_running', row: entry });
        }
    }
    return { recognized: true, jobs };
}
/**
 * Read what a job was sent with from its queue row, or from the copy of that row its history record
 * keeps.
 */
export function comfySubmittedPrompt(row) {
    if (!isQueueRow(row))
        return null;
    const [, , output, extraData] = row;
    const png = isRecord(extraData) ? extraData.extra_pnginfo : null;
    return { output, workflow: isRecord(png) ? png.workflow : null };
}
/** The same acceptance identity is required to advance a group and to associate its results. */
export function acceptedComfyPromptId(reply) {
    if (!isRecord(reply) || reply.accepted === false)
        return null;
    const id = reply.prompt_id;
    return typeof id === 'string' && id.trim() && id.length <= 4096 ? id : null;
}
/** Recover the accepted priority from a matching live or historical queue row. */
export function comfyQueuePosition(row, id) {
    if (!isQueueRow(row) || row[1] !== id)
        return null;
    const position = row[0];
    return typeof position === 'number' && Number.isFinite(position) ? position : null;
}
/** A queue row carries its job id second, after its queue number. */
function isQueueRow(entry) {
    return Array.isArray(entry) && typeof entry[1] === 'string';
}
