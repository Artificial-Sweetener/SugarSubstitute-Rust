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
/** Show only requested scene diagnostics, keeping reading position while more jobs finish. */
import { relocateControl } from '../../core/ControlPlacement.js';
import { ModalShell } from '../../dialogs/ModalShell.js';
/** Put diagnostic text, including untrusted node messages, into text nodes only. */
function line(document, tag, text) {
    const element = document.createElement(tag);
    element.textContent = text;
    return element;
}
/** Describe the failing node and the underlying error without repeating an empty prefix. */
export function describeSceneProblem(problem) {
    return [problem.node, problem.kind, problem.message].filter(Boolean).join(' · ');
}
/** Keep open disclosures intact as more failures arrive through history and execution events. */
export class SceneFailureDetails {
    document;
    #dialog;
    #lists = new Map();
    #order = new WeakMap();
    #active = null;
    #body = null;
    #submission = null;
    /** Use the same modal and focus restoration as the rest of SugarCubes. */
    constructor(document) {
        this.document = document;
        this.#dialog = new ModalShell({
            adapter: { getDocument: () => document, getWindow: () => document.defaultView },
        });
    }
    /** Materialize diagnostics only after a person opens Details. */
    open(report) {
        this.#active = report;
        this.#lists.clear();
        this.#submission = null;
        const body = this.document.createElement('div');
        body.className = 'sc-scene-diagnostics';
        this.#body = body;
        this.update(report);
        void this.#dialog
            .open({
            title: 'Scene failures',
            body,
            showCancel: false,
            confirmLabel: 'Close',
            onConfirm: () => this.#dialog.close(true),
        })
            .then(() => {
            if (this.#body !== body)
                return;
            this.#active = null;
            this.#body = null;
            this.#lists.clear();
            this.#submission = null;
            body.remove();
        });
    }
    /** Keep job identifiers and tracebacks collapsed until someone chooses the scene. */
    update(report) {
        if (report !== this.#active || !this.#body)
            return;
        const refusal = report.submission;
        if (refusal && !this.#submission) {
            this.#submission = this.document.createElement('section');
            this.#submission.append(line(this.document, 'h3', refusal.title ? 'Submission stopped at ' + refusal.title : 'Submission stopped'), line(this.document, 'p', describeSceneProblem(refusal)));
            if (refusal.trace)
                this.#submission.append(line(this.document, 'pre', refusal.trace));
            this.#body.prepend(this.#submission);
        }
        for (const cause of report.causes.values()) {
            let group = this.#lists.get(cause);
            if (!group) {
                const section = this.document.createElement('section');
                const list = this.document.createElement('ul');
                const count = this.document.createElement('p');
                section.append(line(this.document, 'h3', describeSceneProblem(cause.problem)), count, list);
                group = { section, list, count };
                this.#lists.set(cause, group);
            }
            const { list, count } = group;
            if (list.childElementCount === cause.entries.length)
                continue;
            count.textContent =
                cause.entries.length === 1 ? '1 scene' : String(cause.entries.length) + ' scenes';
            for (const entry of cause.entries.slice(list.childElementCount)) {
                const item = this.document.createElement('li');
                const details = this.document.createElement('details');
                details.append(line(this.document, 'summary', entry.title), line(this.document, 'code', 'Job ' + entry.job));
                if (entry.trace)
                    details.append(line(this.document, 'pre', entry.trace));
                item.append(details);
                this.#place(list, item, entry.order);
                this.#place(this.#body, group.section, entry.order);
            }
        }
    }
    /** Append in the usual case. A late earlier scene can also move its whole cause forward. */
    #place(parent, element, order) {
        const previous = this.#order.get(element);
        if (previous !== undefined && previous <= order)
            return;
        let before = null;
        const last = parent.lastElementChild;
        if (last && (this.#order.get(last) ?? -1) > order) {
            // The submission message has no scene position and always precedes the causes.
            const children = parent.children;
            let low = 0;
            let high = children.length - 1;
            while (low < high) {
                const middle = Math.floor((low + high) / 2);
                const child = children.item(middle);
                if (child && (this.#order.get(child) ?? -1) > order)
                    high = middle;
                else
                    low = middle + 1;
            }
            before = children.item(low);
        }
        this.#order.set(element, order);
        if (before !== element)
            relocateControl(element, parent, before);
    }
    /** Release the modal and its listeners with the owning runtime. */
    dispose() {
        this.#dialog.close(false);
        this.#dialog.elements.overlay?.remove();
    }
}
