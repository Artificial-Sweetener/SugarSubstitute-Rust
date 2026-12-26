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
/** Show saved workflows immediately, independently of thumbnail storage and media availability. */
import { ModalShell } from '../dialogs/ModalShell.js';
import { comfyFileViewPath } from '../core/ComfyFileView.js';
const style = `
.sc-start-grid{overflow:auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(216px,100%),1fr));gap:16px;align-content:start;padding:4px;margin:12px -4px 0}
.sc-start-grid button{display:grid;grid-template-columns:minmax(0,1fr);text-align:left;min-width:0;padding:0 0 12px;overflow:hidden;border-radius:8px;border:1px solid var(--sc-field-stroke,currentColor);background:var(--sc-field-fill,transparent);color:inherit;font:inherit;cursor:pointer}
.sc-start-grid button:is(:hover,:focus-visible){outline:2px solid var(--sc-brand-fill,currentColor);outline-offset:1px}
.sc-start-grid span{display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;width:100%;aspect-ratio:16/10;overflow:hidden;background:color-mix(in srgb,currentColor 6%,transparent);color:var(--sc-text-subtle,inherit);font-size:13px}
.sc-start-grid img{height:100%;width:100%;object-fit:contain;min-height:0}
.sc-start-grid :is(strong,small){margin:0 12px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.sc-start-grid strong{font-size:14px;margin-top:12px}
.sc-start-grid small{margin-top:4px;color:var(--sc-text-subtle,inherit)}
`;
/** Share the same keyboard-accessible start page between the File and desktop menus. */
export class WorkflowStartPage {
    document;
    library;
    previews;
    #shell;
    #opening = false;
    constructor(document, library, previews) {
        this.document = document;
        this.library = library;
        this.previews = previews;
        this.#shell = new ModalShell({
            adapter: { getDocument: () => document, getWindow: () => document.defaultView },
            dialogClassName: 'sc-workflow-start',
            size: 'full-window',
        });
    }
    show() {
        if (this.#opening)
            return;
        const shell = this.#shell;
        const css = this.document.createElement('style');
        css.textContent = style;
        const search = this.document.createElement('input');
        search.type = 'search';
        search.className = 'sugarcubes-modal__text-input';
        search.placeholder = 'Find a workflow or folder';
        search.setAttribute('aria-label', search.placeholder);
        const grid = this.document.createElement('div');
        grid.className = 'sc-start-grid';
        const message = this.document.createElement('p');
        message.setAttribute('role', 'status');
        const closed = shell.open({
            title: 'Saved workflows',
            body: [css, search, grid, message],
            initialFocus: () => search,
            showCancel: false,
            confirmLabel: 'Close',
            onConfirm: () => shell.close(null),
        });
        void closed.then(() => grid.replaceChildren());
        try {
            const cards = this.library.paths().map((path) => this.#card(path));
            const filter = () => {
                const query = search.value.trim().toLowerCase();
                const visible = cards.filter((card) => card.title.toLowerCase().includes(query));
                grid.replaceChildren(...visible);
                message.hidden = visible.length > 0;
                message.textContent = cards.length
                    ? 'No workflows match this search.'
                    : 'Save a workflow in ComfyUI to see it here.';
            };
            search.addEventListener('input', filter);
            search.addEventListener('keydown', (event) => {
                if (event.key === 'Enter' && !event.isComposing) {
                    event.preventDefault();
                    grid.querySelector('button')?.click();
                }
            });
            filter();
            void this.previews.read().then((files) => {
                if (!grid.isConnected)
                    return;
                // A workflow can overwrite its previous image at the same path.
                const revision = String(Date.now());
                for (const card of cards) {
                    const file = files.get(card.title);
                    const preview = card.querySelector('span');
                    if (!file || !preview)
                        continue;
                    const image = this.document.createElement('img');
                    image.alt = '';
                    image.loading = 'lazy';
                    image.addEventListener('error', () => {
                        preview.textContent = 'Preview unavailable';
                    });
                    image.src = comfyFileViewPath({ ...file, preview: 'webp;80', revision }, 'api');
                    preview.replaceChildren(image);
                }
            });
        }
        catch (error) {
            shell.setError(error instanceof Error ? error.message : 'Saved workflows are unavailable.');
        }
    }
    #card(path) {
        const card = this.document.createElement('button');
        card.type = 'button';
        card.title = path;
        card.setAttribute('aria-label', 'Open ' + path);
        const preview = this.document.createElement('span');
        preview.textContent = 'No preview';
        const title = this.document.createElement('strong');
        const folder = this.document.createElement('small');
        const parts = path.split('/');
        title.textContent = parts.pop()?.replace(/\.json$/i, '') ?? path;
        folder.textContent = parts.join(' / ');
        card.append(preview, title, folder);
        card.addEventListener('click', () => {
            void this.#open(path);
        });
        return card;
    }
    async #open(path) {
        if (this.#opening)
            return;
        this.#opening = true;
        this.#shell.setBusy(true);
        try {
            await this.library.open(path);
            this.#shell.close(null);
        }
        catch (error) {
            this.#shell.setError(error instanceof Error ? error.message : 'Could not open this workflow.');
        }
        finally {
            this.#opening = false;
            this.#shell.setBusy(false);
        }
    }
    dispose() {
        this.#shell.close(null);
    }
}
