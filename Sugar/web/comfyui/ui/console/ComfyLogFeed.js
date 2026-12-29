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
 * Read ComfyUI's own output through the log feed its Logs panel uses.
 *
 * ComfyUI keeps its recent output (`getRawLogs`), and streams new output as `logs` events to a
 * client that subscribed (`subscribeLogs`). It forgets a client whose connection ends, and a
 * restarted ComfyUI never knew it, so the feed subscribes again after every reconnection and
 * takes what was written meanwhile from the kept output.
 */
import { ComfyApiEvents } from '../core/ComfyApiEvents.js';
import { onComfyReconnected } from '../core/ComfyReconnection.js';
import { untilDelivered, UndeliveredRequestError } from '../core/RequestDelivery.js';
import { isRecord } from '../types/common.js';
/** Narrow ComfyUI's API client to the log calls, or null when it lacks them. */
function readLogApi(value) {
    if (!isRecord(value))
        return null;
    const calls = ['getRawLogs', 'subscribeLogs'];
    return calls.every((name) => typeof value[name] === 'function')
        ? value
        : null;
}
/** The entries of a log payload: `{ entries: [{ t, m }] }`, without anything malformed. */
function readLogEntries(value) {
    const entries = isRecord(value) ? value.entries : null;
    if (!Array.isArray(entries))
        return [];
    return entries.flatMap((entry) => {
        if (!isRecord(entry) || typeof entry.m !== 'string')
            return [];
        return [{ at: typeof entry.t === 'string' ? entry.t : '', text: entry.m }];
    });
}
/** The lines of one entry; a line's own end adds no empty line. */
function linesOf(entry) {
    const lines = entry.text.replace(/\r\n?/g, '\n').split('\n');
    if (lines.at(-1) === '')
        lines.pop();
    return lines;
}
/** The text lines of a log payload, in ComfyUI's order. */
export function readLogLines(value) {
    return readLogEntries(value).flatMap(linesOf);
}
/** Whether ComfyUI's client got no answer at all, as from a ComfyUI that is away. */
function unanswered(error) {
    return isRecord(error) && error.isAxiosError === true && !isRecord(error.response);
}
/** ComfyUI's output from the moment the console opens until it closes, across restarts. */
export class ComfyLogFeed {
    report;
    #api;
    #eventApi;
    #receive = null;
    #reading = null;
    /** Streamed while the kept output is read, and shown after it. */
    #held = [];
    #last = null;
    #stopReconnections = null;
    /**
     * Bind to ComfyUI's API client; throws when it offers no log feed. `report` receives a request
     * ComfyUI refused. One it never answered is no failure: the feed goes on once it is back.
     */
    constructor(api, report) {
        this.report = report;
        const logs = readLogApi(api);
        if (!logs)
            throw new Error('ComfyUI offers no log feed.');
        this.#api = logs;
        this.#eventApi = new ComfyApiEvents(api);
    }
    /** Deliver the kept output not delivered before, then every new line, until `close`. */
    open(receive) {
        this.#receive = receive;
        this.#eventApi.addEventListener('logs', this.#written);
        this.#stopReconnections ??= onComfyReconnected(this.#eventApi, () => this.#follow());
        this.#follow();
    }
    /** Stop receiving and end the subscription, which a ComfyUI that is away does not hold. */
    close() {
        if (!this.#receive)
            return;
        this.#receive = null;
        this.#reading?.abort();
        this.#reading = null;
        this.#held = [];
        this.#eventApi.removeEventListener('logs', this.#written);
        this.#stopReconnections?.();
        this.#stopReconnections = null;
        this.#api.subscribeLogs(false).catch((error) => {
            if (!unanswered(error))
                this.report(error);
        });
    }
    /** Subscribe with the ComfyUI that answers now, and catch up on what it wrote before. */
    #follow() {
        this.#reading?.abort();
        const reading = new AbortController();
        this.#reading = reading;
        const settle = (kept) => {
            const held = this.#held;
            this.#reading = null;
            this.#held = [];
            this.#deliverNewer(kept);
            this.#deliverNewer(held);
        };
        untilDelivered(() => this.#read(), reading.signal, () => undefined).then((kept) => {
            if (!reading.signal.aborted)
                settle(kept);
        }, (error) => {
            if (reading.signal.aborted)
                return;
            settle([]);
            this.report(error);
        });
    }
    /** Subscribe before reading, so nothing written in between is missed. */
    async #read() {
        try {
            await this.#api.subscribeLogs(true);
            return readLogEntries(await this.#api.getRawLogs());
        }
        catch (error) {
            throw unanswered(error) ? new UndeliveredRequestError(undefined, { cause: error }) : error;
        }
    }
    #written = (event) => {
        const entries = readLogEntries(event instanceof CustomEvent ? event.detail : null);
        if (this.#reading)
            this.#held.push(...entries);
        else
            this.#deliver(entries);
    };
    /** Deliver what follows the last entry delivered; output read twice is shown once. */
    #deliverNewer(entries) {
        const last = this.#last;
        const known = last?.at
            ? entries.findLastIndex((entry) => entry.at < last.at || (entry.at === last.at && entry.text === last.text))
            : -1;
        this.#deliver(entries.slice(known + 1));
    }
    #deliver(entries) {
        this.#last = entries.at(-1) ?? this.#last;
        const lines = entries.flatMap(linesOf);
        if (lines.length)
            this.#receive?.(lines);
    }
}
