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
 * Relabel a host button's tooltip. PrimeVue's directive keeps the text to show on the button
 * itself; a Reka tooltip draws its text when it opens, so each one that opens for a relabelled
 * button is given the label then.
 */
import {
  comfyRekaTooltip,
  comfyTooltipSelector,
  describingComfyTooltipTexts,
  mountedComfyTooltipId,
} from '../core/ComfyTooltipParts.js';
import { HostSurfaceObserver } from '../core/HostSurfaceObserver.js';

const TOOLTIP_VALUE_PROPERTY = '$_ptooltipValue';

/** Preserve the exact host presentation that must be restored after Cube selection. */
export interface PrimeVueTooltipPresentationState {
  ariaLabel: string | null;
  title: string | null;
  hadTooltipValue: boolean;
  tooltipValue: unknown;
}

/** Own the narrow PrimeVue compatibility contract required to relabel a host button. */
export class PrimeVueTooltipPresentationAdapter {
  readonly #document: Document;
  readonly #logger: Pick<Console, 'warn'>;
  readonly #warnedTargets = new WeakSet<HTMLElement>();
  readonly #relabelled = new Map<HTMLElement, string>();
  #opened: HostSurfaceObserver | null = null;
  readonly #hostText = new Map<HTMLElement, string>();
  readonly #ownerOf = new WeakMap<HTMLElement, HTMLElement>();

  /** Bind browser and observability collaborators at the host adapter boundary. */
  constructor(options: { document: Document; logger: Pick<Console, 'warn'> }) {
    this.#document = options.document;
    this.#logger = options.logger;
  }

  /** Capture the host-owned values before SugarCubes presents a Cube action. */
  capture(target: HTMLElement): PrimeVueTooltipPresentationState {
    return {
      ariaLabel: target.getAttribute('aria-label'),
      title: target.getAttribute('title'),
      hadTooltipValue: Reflect.has(target, TOOLTIP_VALUE_PROPERTY),
      tooltipValue: Reflect.get(target, TOOLTIP_VALUE_PROPERTY),
    };
  }

  /** Present one label through PrimeVue without creating a competing native tooltip. */
  present(target: HTMLElement, label: string): void {
    target.setAttribute('aria-label', label);
    target.removeAttribute('title');
    if (Reflect.has(target, TOOLTIP_VALUE_PROPERTY)) {
      Reflect.set(target, TOOLTIP_VALUE_PROPERTY, label);
    } else if (target.matches(comfyRekaTooltip.owner)) {
      this.#relabelled.set(target, label);
      this.#opened ??= new HostSurfaceObserver(
        this.#document.body,
        comfyRekaTooltip.root,
        () => this.#relabelOpened(),
        { content: true },
      );
      this.#relabelOpened();
    } else if (!this.#warnedTargets.has(target)) {
      this.#warnedTargets.add(target);
      this.#logger.warn(
        'SugarCubes: Comfy PrimeVue tooltip compatibility contract is unavailable.',
      );
    }
    this.#replaceVisibleTooltipText(target, label);
  }

  /** Restore the exact host values when the action no longer targets a Cube. */
  restore(target: HTMLElement, state: PrimeVueTooltipPresentationState): void {
    restoreAttribute(target, 'aria-label', state.ariaLabel);
    restoreAttribute(target, 'title', state.title);
    if (this.#relabelled.delete(target)) {
      for (const [text, original] of this.#hostText) {
        if (text.isConnected && this.#ownerOf.get(text) === target) text.textContent = original;
        if (!text.isConnected || this.#ownerOf.get(text) === target) this.#hostText.delete(text);
      }
      if (!this.#relabelled.size) {
        this.#opened?.disconnect();
        this.#opened = null;
      }
      return;
    }
    if (state.hadTooltipValue) Reflect.set(target, TOOLTIP_VALUE_PROPERTY, state.tooltipValue);
    else Reflect.deleteProperty(target, TOOLTIP_VALUE_PROPERTY);
    if (typeof state.tooltipValue === 'string') {
      this.#replaceVisibleTooltipText(target, state.tooltipValue);
    }
  }

  /** Give every open tooltip of a relabelled button its label, keeping the host's text. */
  #relabelOpened(): void {
    for (const text of this.#hostText.keys()) if (!text.isConnected) this.#hostText.delete(text);
    for (const [target, label] of this.#relabelled) {
      if (!target.isConnected) {
        this.#relabelled.delete(target);
        continue;
      }
      for (const text of describingComfyTooltipTexts(this.#document, target)) {
        if (text.textContent === label) continue;
        if (!this.#hostText.has(text)) {
          this.#hostText.set(text, text.textContent ?? '');
          this.#ownerOf.set(text, target);
        }
        text.textContent = label;
      }
    }
  }

  /** Synchronize a tooltip that was already mounted when selection changed. */
  #replaceVisibleTooltipText(target: HTMLElement, label: string): void {
    const tooltipId = mountedComfyTooltipId(target);
    if (!tooltipId) return;
    const tooltip = this.#document.getElementById(tooltipId);
    const text = tooltip?.querySelector<HTMLElement>(comfyTooltipSelector.presentationText);
    if (text && text.textContent !== label) text.textContent = label;
  }
}

/** Restore one optional host attribute without manufacturing an empty value. */
function restoreAttribute(element: HTMLElement, name: string, value: string | null): void {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}
