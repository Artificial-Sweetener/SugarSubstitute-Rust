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
 * Own the shared SugarCubes modal shell in `frontend/comfyui/ui/dialogs/ModalShell.js`.
 */
import { comfyButton, comfyControlClass } from '../core/ComfyControlClasses.js';
import { COMFY_DIALOG_PARTS } from './ComfyDialogParts.js';
import { createComfyDialogElement } from './ComfyDialogElement.js';
import { injectDialogStyles } from './DialogStyles.js';
import { ModalAppearance } from './ModalAppearance.js';
import { ModalDismissal } from './ModalDismissal.js';
import { mountModalLayer } from './ModalLayer.js';
/**
 * Coordinate shared modal shell behavior for SugarCubes dialogs.
 */
export class ModalShell {
    appearance;
    documentRef;
    windowRef;
    variantClassName;
    dialogClassName;
    size;
    cancelAsked = false;
    elements;
    resolver;
    keydownHandler;
    options;
    focusTarget;
    previousActiveElement;
    dismissal;
    /** Reserve Escape before native document handlers while respecting child popup ownership. */
    captureEscape = (event) => {
        this.dismissal.captureEscape(event);
    };
    /** Bind presentation lifetimes and one cancellation policy to the host document. */
    constructor({ adapter, appearanceSource, variantClassName = '', dialogClassName = '', size = 'standard', } = {}) {
        this.appearance = new ModalAppearance(appearanceSource);
        this.documentRef = adapter?.getDocument?.() || null;
        this.windowRef = adapter?.getWindow?.() || null;
        this.variantClassName = variantClassName || '';
        this.dialogClassName = dialogClassName || '';
        this.size = size;
        this.elements = {};
        this.resolver = null;
        this.keydownHandler = null;
        this.options = {};
        this.focusTarget = null;
        this.previousActiveElement = null;
        this.dismissal = new ModalDismissal(this.documentRef, () => this.elements.dialog, () => this.options, () => this.cancel());
    }
    /** Create persistent controls with explicit host-independent accessibility attributes. */
    ensureElements() {
        if (this.elements.overlay) {
            return;
        }
        injectDialogStyles(this.documentRef);
        const overlay = createComfyDialogElement('div.sugarcubes-modal-overlay');
        if (this.variantClassName) {
            overlay.classList.add(this.variantClassName);
        }
        if (this.size === 'full-window')
            overlay.classList.add('sugarcubes-modal-overlay--full-window');
        const dialogClassNames = [
            'sugarcubes-modal',
            COMFY_DIALOG_PARTS.rootClass,
            comfyControlClass.component,
        ];
        if (this.dialogClassName) {
            dialogClassNames.push(this.dialogClassName);
        }
        if (this.size === 'full-window')
            dialogClassNames.push('sugarcubes-modal--full-window');
        const dialog = createComfyDialogElement('div', { className: dialogClassNames.join(' ') });
        dialog.setAttribute('role', 'dialog');
        dialog.setAttribute('aria-modal', 'true');
        const titleEl = createComfyDialogElement(`span${COMFY_DIALOG_PARTS.title}`);
        const closeButton = createComfyDialogElement(`button${comfyButton.selector}.sugarcubes-modal__close`, {
            type: 'button',
            title: 'Close',
        });
        closeButton.setAttribute('aria-label', 'Close dialog');
        const header = createComfyDialogElement(`div${COMFY_DIALOG_PARTS.header}`, [
            titleEl,
            closeButton,
        ]);
        const descriptionEl = createComfyDialogElement('div.sugarcubes-modal__description');
        const content = createComfyDialogElement(`div${COMFY_DIALOG_PARTS.content}`);
        const errorEl = createComfyDialogElement('div.sugarcubes-modal__error');
        errorEl.setAttribute('role', 'alert');
        errorEl.setAttribute('aria-live', 'polite');
        const footerMeta = createComfyDialogElement('div.sugarcubes-modal__footer-meta');
        const cancelButton = createComfyDialogElement(`button${comfyButton.selector}.${comfyControlClass.text}.${comfyControlClass.secondary}`, {
            type: 'button',
            textContent: 'Cancel',
        });
        const confirmButton = createComfyDialogElement(`button${comfyButton.selector}`, {
            type: 'button',
            textContent: 'Confirm',
        });
        const actions = createComfyDialogElement('div.sugarcubes-modal__footer-actions', [
            cancelButton,
            confirmButton,
        ]);
        const footer = createComfyDialogElement(`div${COMFY_DIALOG_PARTS.footer}.sugarcubes-modal__footer`, [footerMeta, actions]);
        content.append(descriptionEl, errorEl);
        dialog.append(header, content, footer);
        overlay.appendChild(dialog);
        this.documentRef?.body?.appendChild(overlay);
        overlay.addEventListener('pointerdown', (event) => this.dismissal.press(event), true);
        overlay.addEventListener('click', (event) => this.dismissal.outside(event));
        closeButton.addEventListener('click', () => this.dismissal.dismiss());
        cancelButton.addEventListener('click', () => this.dismissal.dismiss());
        confirmButton.addEventListener('click', () => {
            this.options.onConfirm?.();
        });
        this.elements = {
            overlay,
            dialog,
            titleEl,
            closeButton,
            content,
            descriptionEl,
            errorEl,
            footerMeta,
            footer,
            confirmButton,
            cancelButton,
            actions,
        };
    }
    /** Open an owned, themed dialog while preserving the caller's form and result contract. */
    open({ title = '', description = [], body = [], footerMeta = [], confirmLabel = 'Confirm', cancelLabel = 'Cancel', confirmClassName = '', cancelResult = null, allowEscapeClose = true, allowOverlayClose = true, showCancel = true, onConfirm = null, initialFocus = null, beforeCancel = null, } = {}) {
        this.ensureElements();
        const { overlay, dialog, content, titleEl, confirmButton, cancelButton } = this.elements;
        if (!overlay || !dialog || !content || !titleEl || !confirmButton || !cancelButton) {
            return Promise.resolve(cancelResult);
        }
        if (this.resolver) {
            this.close(this.options.cancelResult);
        }
        this.options = {
            cancelResult,
            allowEscapeClose,
            allowOverlayClose,
            onConfirm,
            beforeCancel,
        };
        this.focusTarget = typeof initialFocus === 'function' ? initialFocus : null;
        const activeElement = this.documentRef?.activeElement;
        this.previousActiveElement = activeElement instanceof HTMLElement ? activeElement : null;
        if (this.documentRef)
            mountModalLayer(this.documentRef, overlay);
        overlay.classList.add('is-visible');
        this.appearance.open(overlay);
        overlay.style.display = 'flex';
        titleEl.textContent = title || '';
        dialog.setAttribute('aria-label', title || 'SugarCubes');
        this.setDescription(description);
        this.setBody(body);
        this.setFooterMeta(footerMeta);
        this.setError('');
        this.setButtonClass(confirmButton, confirmClassName);
        confirmButton.textContent = confirmLabel || 'Confirm';
        confirmButton.dataset.allowConfirm = 'true';
        cancelButton.textContent = cancelLabel || 'Cancel';
        cancelButton.style.display = showCancel ? '' : 'none';
        this.setBusy(false);
        // Escape is claimed only in the capture phase, which yields to a popup that owns it. Claiming it
        // again here would spend the key before a popup that listens on the window could close.
        const onKeydown = (event) => {
            if (event.defaultPrevented || !this.dismissal.isFrontmost())
                return;
            if (event.key === 'Enter') {
                const target = event.target;
                if (typeof HTMLTextAreaElement !== 'undefined' && target instanceof HTMLTextAreaElement) {
                    return;
                }
                if (this.elements.confirmButton?.disabled) {
                    return;
                }
                const tagName = target instanceof Element ? target.tagName.toLowerCase() : '';
                if (tagName === 'button') {
                    return;
                }
                event.preventDefault();
                this.options.onConfirm?.();
            }
        };
        this.windowRef?.addEventListener?.('keydown', onKeydown);
        this.windowRef?.addEventListener?.('keydown', this.captureEscape, true);
        this.keydownHandler = onKeydown;
        this.focusInitialTarget();
        return new Promise((resolve) => {
            this.resolver = resolve;
        });
    }
    /** Dismiss at the person's request, once the dialog's own question, if any, agrees. */
    cancel() {
        const ask = this.options.beforeCancel;
        if (!ask) {
            this.close(this.options.cancelResult);
            return;
        }
        if (this.cancelAsked)
            return;
        this.cancelAsked = true;
        const options = this.options;
        void ask()
            .then((agreed) => {
            // A dialog already closed or reopened meanwhile is not closed by the old answer.
            if (agreed && this.options === options)
                this.close(options.cancelResult);
        })
            .finally(() => {
            this.cancelAsked = false;
        });
    }
    /** Release visible dialog resources and restore focus before resolving the caller. */
    close(result) {
        if (!this.elements.overlay) {
            return;
        }
        if (this.keydownHandler) {
            this.windowRef?.removeEventListener?.('keydown', this.keydownHandler);
            this.windowRef?.removeEventListener?.('keydown', this.captureEscape, true);
            this.keydownHandler = null;
        }
        this.elements.overlay.classList.remove('is-visible');
        this.appearance.close();
        this.elements.overlay.style.display = 'none';
        this.options = {};
        this.dismissal.reset();
        this.focusTarget = null;
        const focusTarget = this.previousActiveElement;
        this.previousActiveElement = null;
        focusTarget?.focus?.();
        if (this.resolver) {
            const resolve = this.resolver;
            this.resolver = null;
            resolve(result);
        }
    }
    setDescription(description) {
        if (!this.elements.descriptionEl) {
            return;
        }
        const lines = (Array.isArray(description) ? description : [description])
            .map((value) => (typeof value === 'string' ? value : ''))
            .filter(Boolean);
        const nodes = lines.map((value) => createComfyDialogElement('p', { textContent: value }));
        this.elements.descriptionEl.replaceChildren(...nodes);
        this.elements.descriptionEl.style.display = nodes.length ? '' : 'none';
    }
    setBody(body) {
        if (!this.elements.content || !this.elements.descriptionEl || !this.elements.errorEl) {
            return;
        }
        const nodes = Array.isArray(body) ? body : [body];
        const filtered = nodes.filter((entry) => Boolean(entry));
        const dynamicNodes = filtered.map((entry) => {
            if (typeof entry === 'string') {
                return createComfyDialogElement('p', { textContent: entry });
            }
            return entry;
        });
        this.elements.content.replaceChildren(this.elements.descriptionEl, this.elements.errorEl, ...dynamicNodes);
    }
    setFooterMeta(content) {
        if (!this.elements.footerMeta || !this.elements.footer) {
            return;
        }
        const nodes = Array.isArray(content) ? content : [content];
        const filtered = nodes.filter((entry) => entry instanceof Node);
        this.elements.footerMeta.replaceChildren(...filtered);
        this.elements.footerMeta.style.display = filtered.length ? '' : 'none';
        this.elements.footer.classList.toggle('sugarcubes-modal__footer--meta', filtered.length > 0);
    }
    setError(message) {
        if (!this.elements.errorEl) {
            return;
        }
        const text = typeof message === 'string' ? message.trim() : '';
        this.elements.errorEl.textContent = text;
        this.elements.errorEl.style.display = text ? '' : 'none';
    }
    /** Keep all cancellation routes and acceptance controls aligned during a transaction. */
    setBusy(busy) {
        const isBusy = Boolean(busy);
        this.dismissal.setBusy(isBusy);
        if (this.elements.closeButton)
            this.elements.closeButton.disabled = isBusy;
        if (this.elements.confirmButton) {
            const allowConfirm = this.elements.confirmButton.dataset.allowConfirm !== 'false';
            this.elements.confirmButton.disabled = isBusy || !allowConfirm;
            this.elements.confirmButton.dataset.busy = isBusy ? 'true' : 'false';
        }
        if (this.elements.cancelButton) {
            this.elements.cancelButton.disabled = isBusy;
        }
        if (this.elements.dialog) {
            this.elements.dialog.classList.toggle('is-busy', isBusy);
        }
    }
    /** Retain acceptance eligibility without re-enabling a busy transaction. */
    setConfirmEnabled(enabled) {
        if (!this.elements.confirmButton) {
            return;
        }
        this.elements.confirmButton.dataset.allowConfirm = enabled ? 'true' : 'false';
        this.elements.confirmButton.disabled = this.dismissal.busy || !enabled;
    }
    focusInitialTarget() {
        const explicit = this.focusTarget?.();
        if (explicit?.focus) {
            explicit.focus();
            explicit.select?.();
            return;
        }
        this.elements.confirmButton?.focus?.();
    }
    setButtonClass(button, className) {
        if (!button) {
            return;
        }
        const base = [comfyControlClass.button, comfyControlClass.component];
        if (button === this.elements.cancelButton) {
            base.push(comfyControlClass.text, comfyControlClass.secondary);
        }
        if (className) {
            base.push(className);
        }
        button.className = base.join(' ');
    }
}
