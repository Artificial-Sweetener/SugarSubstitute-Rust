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
/** Own host feedback. */
/** Route host feedback through one owner. */
export class CubeHostFeedback {
    #toast;
    #logger;
    constructor(options) {
        this.#toast = options.toast;
        this.#logger = options.logger;
    }
    /** Return a stable display message for an unknown failure. */
    readErrorMessage(error) {
        return error instanceof Error ? error.message : String(error);
    }
    /** Report one kind of failure: the log keeps its cause, the person sees its title and message. */
    failure(logged, title) {
        return (error) => {
            this.#logger.error(logged, { error });
            this.pushToast('error', title, this.readErrorMessage(error));
        };
    }
    /** Push one host-facing toast through the configured feedback service. */
    pushToast(severity, summary, detail) {
        this.#toast?.push?.(severity, summary, detail);
    }
    /**
     * Show one sentence the desktop host has for the person, in the host's own words. A lasting
     * line stays until dismissed and answers whether the host's notifications showed it.
     */
    showHostLine(line) {
        if (line.lasting)
            return this.pushLastingToast(line.tone, line.text, '');
        this.pushToast(line.tone, line.text, '');
        return true;
    }
    /** Push one toast that stays until dismissed; answer whether the host showed it. */
    pushLastingToast(severity, summary, detail) {
        return this.#toast?.pushLasting(severity, summary, detail) ?? false;
    }
    /** Push one toast that stays until dismissed or withdrawn; answer with its withdrawal. */
    pushStandingToast(severity, summary, detail) {
        return this.#toast?.pushStanding(severity, summary, detail) ?? null;
    }
}
