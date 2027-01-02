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
/** Present one non-modal, dismissible summary per run and keep the same controls while it updates. */
import { CommandButtonMount } from '../../surface/appearance/CommandButtonMount.js';
import { readOwnedDarkTheme } from '../../surface/appearance/OwnedColorScheme.js';
import { applyOwnedTheme } from '../../surface/appearance/ThemeService.js';
import { subscribeVisualStyle } from '../../surface/appearance/VisualStyleBoundary.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import { DIALOG_OVERLAY_Z_INDEX } from '../../core/OverlayStacking.js';
import { describeSceneProblem, SceneFailureDetails } from './SceneFailureDetails.js';
/** Keep the number of accepted jobs distinct from the number of failed executions. */
function headline(report) {
    const failed = report.failed === 0
        ? ''
        : report.total === 1
            ? 'Scene failed'
            : String(report.failed) + ' of ' + String(report.total) + ' scenes failed';
    const stopped = report.submission;
    const accepted = stopped
        ? report.total === 1
            ? 'Scene submission stopped'
            : String(stopped.confirmed) + ' of ' + String(report.total) + ' scenes confirmed'
        : '';
    return [accepted, failed].filter(Boolean).join(' · ');
}
/** Keep a second or hundredth failure from covering controls, taking focus or mounting another alert. */
export class SceneFailureNotices {
    document;
    fallback;
    #notices = new Map();
    #details;
    #stack = null;
    #style = null;
    #stopTheme = null;
    /** Defer all page changes until a scene actually fails. */
    constructor(document, fallback) {
        this.document = document;
        this.fallback = fallback;
        this.#details = new SceneFailureDetails(document);
    }
    /** Update two text nodes in place. Detailed job lists stay off the page until requested. */
    show(report, dismiss) {
        const heading = headline(report);
        const stopped = report.submission;
        const cause = report.causes.values().next().value;
        const problem = stopped ?? cause?.problem;
        if (!problem)
            return;
        const title = stopped?.title ?? (report.failed === 1 ? cause?.entries[0]?.title : '');
        const summary = report.causes.size > 1 && !stopped
            ? String(report.causes.size) + ' different errors'
            : describeSceneProblem(problem);
        const text = title ? title + ' — ' + summary : summary;
        const notice = this.#notices.get(report);
        if (notice) {
            if (notice.title.data !== heading)
                notice.title.data = heading;
            if (notice.message.data !== text)
                notice.message.data = text;
        }
        else {
            try {
                this.#create(report, dismiss, heading, text);
            }
            catch (error) {
                // Comfy may only display its last job. Keep one lasting message for the run.
                const failure = stopped ? heading + ' — ' + text : text;
                if (!this.fallback(failure + '\nCheck the ComfyUI queue for job details.', error))
                    throw error;
                dismiss();
                return;
            }
        }
        this.#details.update(report);
    }
    /** Mount the notice once. Announce the first failure without reading every increment aloud. */
    #create(report, dismiss, heading, text) {
        const doc = this.document;
        if (!this.#stack) {
            this.#style = doc.createElement('style');
            this.#style.textContent = styles;
            doc.head.append(this.#style);
            this.#stack = doc.createElement('div');
            this.#stack.className = 'sc-scene-notices';
            this.#stack.setAttribute('aria-live', 'polite');
            this.#stack.setAttribute('aria-relevant', 'additions');
            doc.body.append(this.#stack);
            const stack = this.#stack;
            const refresh = () => applyOwnedTheme(stack, readOwnedDarkTheme(doc));
            refresh();
            this.#stopTheme = subscribeVisualStyle(doc, refresh);
        }
        const row = doc.createElement('div');
        row.className = 'sc-scene-notice';
        row.setAttribute('role', 'region');
        row.setAttribute('aria-label', 'Scene failures');
        const title = doc.createTextNode(heading);
        const message = doc.createTextNode(text);
        const header = doc.createElement('strong');
        const summary = doc.createElement('div');
        header.append(title);
        summary.append(message);
        const actions = doc.createElement('div');
        actions.className = 'sc-scene-actions';
        const buttons = [];
        const notice = {
            title,
            message,
            remove: () => {
                for (const button of buttons)
                    button.dispose();
                row.remove();
            },
        };
        try {
            buttons.push(new CommandButtonMount(doc, 'Details', () => this.#details.open(report)));
            buttons.push(new CommandButtonMount(doc, 'Dismiss', () => {
                dismiss();
                notice.remove();
                this.#notices.delete(report);
            }));
            actions.append(...buttons.map((button) => button.element));
            row.append(header, summary, actions);
            this.#stack.prepend(row);
            this.#notices.set(report, notice);
        }
        catch (error) {
            notice.remove();
            throw error;
        }
    }
    /** Withdraw exactly the surfaces created for this execution lifetime. */
    dispose() {
        this.#details.dispose();
        this.#stopTheme?.();
        if (this.#stack)
            applyOwnedTheme(this.#stack, null);
        for (const notice of this.#notices.values())
            notice.remove();
        this.#notices.clear();
        this.#stack?.remove();
        this.#style?.remove();
    }
}
const styles = `
.sc-scene-notices { position:fixed; z-index:${DIALOG_OVERLAY_Z_INDEX - 1}; inset:auto 18px 22px auto;
  width:min(360px,calc(100vw - 36px)); max-height:calc(100vh - 64px); overflow:auto; padding:10px;
  font:13px/1.45 var(--sc-font-family,"Segoe UI",sans-serif); pointer-events:none; }
.sc-scene-notice { pointer-events:auto; padding:14px 16px; border-radius:8px; margin-block-start:6px;
  background:var(${comfyStyleProperty.menuBackground},#262626); color:var(${comfyStyleProperty.foregroundColor},#eee);
  border:1px solid color-mix(in srgb,currentColor 15%,transparent); box-shadow:0 3px 10px #0003; }
.sc-scene-notice strong { display:block; font-weight:600; font-size:14px; }
.sc-scene-notice strong::before { content:''; display:inline-block; vertical-align:1px; margin-inline-end:8px;
  width:8px; height:8px; border-radius:50%; background:var(${comfyStyleProperty.nodeStrokeError},#ec665f); }
.sc-scene-notice strong + div { display:-webkit-box; -webkit-box-orient:vertical; -webkit-line-clamp:3;
  overflow:hidden; overflow-wrap:anywhere; margin-block:6px 12px; }
.sc-scene-actions { display:flex; justify-content:flex-end; gap:8px; }
.sc-scene-diagnostics { overflow-wrap:anywhere; user-select:text; }
.sc-scene-diagnostics section + section { border-top:1px solid color-mix(in srgb,currentColor 16%,transparent); margin-top:14px; padding-top:14px; }
.sc-scene-diagnostics h3 { margin:0; font-size:14px; font-weight:600; }
.sc-scene-diagnostics ul { padding:0; list-style:none; margin:0; }
.sc-scene-diagnostics p { margin:6px 0; }
.sc-scene-diagnostics summary { padding-block:6px; cursor:pointer; }
.sc-scene-diagnostics pre { white-space:pre; font-size:12px; padding:8px; margin-block:6px;
  max-height:30vh; overflow:auto; border-radius:4px; background:color-mix(in srgb,currentColor 5%,transparent); }
`;
