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
/** Keep prompt field preferences local to their workflow. */
import { MIN_PROMPT_HEIGHT, MAX_PROMPT_HEIGHT, } from '../domain/WorkflowView.js';
const HISTORY_LIMIT = 128;
const FIELD_LIMIT = 256;
const MAX_KEY_LENGTH = 4104;
/** Only whole CSS pixel allocations cross the storage boundary. */
function validHeight(value) {
    return (typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= MIN_PROMPT_HEIGHT &&
        value <= MAX_PROMPT_HEIGHT);
}
/** Keep each live occurrence separate, retaining bounded local preferences for future opens. */
export class WorkflowPromptHeights {
    write;
    #open = new Map();
    #history = new Map();
    constructor(stored, write) {
        this.write = write;
        if (!Array.isArray(stored))
            return;
        for (const record of stored.slice(-HISTORY_LIMIT)) {
            if (!Array.isArray(record))
                continue;
            const [key, entries] = record;
            if (typeof key !== 'string' || key.length > MAX_KEY_LENGTH || !Array.isArray(entries))
                continue;
            const fields = new Map();
            for (const pair of entries.slice(-FIELD_LIMIT)) {
                if (Array.isArray(pair) &&
                    typeof pair[0] === 'string' &&
                    pair[0].length <= 512 &&
                    validHeight(pair[1]))
                    fields.set(pair[0], pair[1]);
            }
            if (fields.size)
                this.#history.set(key, fields);
        }
    }
    /** A saved path follows a file across opens. A draft follows its desktop checkpoint entry. */
    bind(id, path, entry) {
        const key = path ? 'file:' + path : entry ? 'draft:' + entry : null;
        const live = this.#open.get(id);
        if (!live) {
            this.#open.set(id, {
                key,
                fields: new Map(key ? this.#history.get(key) : undefined),
                listeners: new Set(),
            });
            return;
        }
        if (key === live.key)
            return;
        live.key = key;
        if (!key)
            return;
        // Save As carries the current choices. A restored entry can replace a provisional binding.
        const stored = this.#history.get(key);
        if (live.fields.size && (path || !stored)) {
            this.#save(live);
            return;
        }
        if (!stored)
            return;
        live.fields = new Map(stored);
        for (const restored of live.listeners)
            restored();
    }
    /** Retire handles together with their workflow, even if a late pointer event fires. */
    retain(ids) {
        for (const id of this.#open.keys())
            if (!ids.includes(id))
                this.#open.delete(id);
    }
    /** Pin a field to its original occurrence across tab switches and delayed editor creation. */
    field(id, field) {
        const live = this.#open.get(id);
        if (!live || !field || field.length > 512)
            return null;
        return {
            read: () => live.fields.get(field) ?? null,
            record: (height) => {
                if (this.#open.get(id) !== live || (live.fields.get(field) ?? null) === height)
                    return;
                if (height !== null && !validHeight(height))
                    return;
                live.fields.delete(field);
                if (height !== null)
                    live.fields.set(field, height);
                this.#save(live);
            },
            subscribe: (restored) => {
                live.listeners.add(restored);
                return () => live.listeners.delete(restored);
            },
        };
    }
    /** Only completed user choices and path changes publish preferences. */
    #save({ key, fields }) {
        if (!key || key.length > MAX_KEY_LENGTH)
            return;
        const previous = this.#history.delete(key);
        if (fields.size)
            this.#history.set(key, new Map([...fields].slice(-FIELD_LIMIT)));
        else if (!previous)
            return;
        const oldest = this.#history.keys().next().value;
        if (this.#history.size > HISTORY_LIMIT && oldest !== undefined)
            this.#history.delete(oldest);
        this.write([...this.#history].map(([name, values]) => [name, [...values]]));
    }
}
