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
/** Animate native card disclosure with clipped height, retaining content until closing completes. */
import {
  COMFY_CARD_FIELDS,
  COMFY_NODE_CARD,
  COMFY_NODE_HEADER,
} from '../../core/ComfyNodeCardLandmarks.js';
import { surfaceMotion } from '../appearance/SurfaceMotionTokens.js';
import { publishDisclosureHeight } from './DisclosureLayout.js';

export interface DisclosureGeometry {
  /** Reuse geometry read before a batch of native cards begins writing layout. */
  fromHeight?: number;
  /** Let content follow the animated extent only for a disclosure that moves its footer. */
  contentLayout?: 'fill';
  closedHeight?(): number;
  expandedHeight?(): number;
  settle?(): Promise<void>;
}

/** Own interruptible disclosure presentation without replacing native controls or persisted flags. */
export class CardDisclosureMotion {
  readonly #target: HTMLElement;
  #animation: Animation | null = null;
  #desired: boolean | null = null;
  #overflow: string | null = null;
  #height: { value: string; priority: string } | null = null;
  #apply: ((collapsed: boolean) => void) | null = null;
  #owner: object | null = null;
  #revision = 0;

  /** Bind the projected mount whose intrinsic height drives its existing masonry layout. */
  constructor(target: HTMLElement) {
    this.#target = target;
  }

  /** Read the visible CSS extent before the scoped native refresh batch changes any card. */
  captureHeight(): number {
    return height(this.#target);
  }

  /** Reverse from the current visible height and commit collapse only after content closes. */
  toggle(
    collapsed: boolean,
    apply: (collapsed: boolean) => void,
    geometry?: DisclosureGeometry,
    owner: object = this.#target,
  ): void {
    const revision = ++this.#revision;
    const sameOwner = this.#owner === owner;
    // The native fields stay mounted until closing finishes. Reopen them on this same frame.
    const reversingClose = sameOwner && this.#desired === true && !collapsed;
    const desired = !(sameOwner ? (this.#desired ?? collapsed) : collapsed);
    const from = geometry?.fromHeight ?? height(this.#target);
    if (!sameOwner && this.#desired !== null) this.#apply?.(this.#desired);
    this.#desired = desired;
    this.#apply = apply;
    this.#owner = owner;
    const root =
      this.#target.querySelector<HTMLElement>(COMFY_NODE_CARD) ??
      this.#target.closest<HTMLElement>(COMFY_NODE_CARD);
    if (!root || !this.#canAnimate(root)) {
      apply(desired);
      this.#release();
      return;
    }
    this.#hold(from, geometry);
    this.#target.dataset.scDisclosureTarget = desired ? 'collapsed' : 'expanded';
    if (!desired) apply(false);
    this.#whenReady(revision, desired || reversingClose ? undefined : geometry?.settle, () => {
      const to = desired
        ? (geometry?.closedHeight?.() ?? collapsedHeight(root))
        : (geometry?.expandedHeight?.() ??
          height(this.#target.querySelector<HTMLElement>(COMFY_NODE_CARD) ?? root));
      this.#run(from, to, () => {
        if (desired) apply(true);
        this.#whenReady(revision, desired ? geometry?.settle : undefined, () => this.#release());
      });
    });
  }

  /** Animate native widget membership changes without inventing a collapsed node state. */
  resize(apply: () => void, geometry?: DisclosureGeometry): void {
    if (this.#desired !== null) {
      apply();
      return;
    }
    const revision = ++this.#revision;
    const from = geometry?.fromHeight ?? height(this.#target);
    const root = this.#target.querySelector<HTMLElement>(COMFY_NODE_CARD);
    if (!root || !this.#canAnimate(root, true)) {
      try {
        apply();
      } finally {
        this.#release();
      }
      return;
    }
    this.#hold(from, geometry);
    try {
      apply();
    } catch (error: unknown) {
      this.#release();
      throw error;
    }
    this.#whenReady(revision, geometry?.settle, () => {
      const to =
        geometry?.expandedHeight?.() ??
        height(this.#target.querySelector<HTMLElement>(COMFY_NODE_CARD) ?? root);
      if (Math.abs(to - from) < 0.5) {
        this.#release();
        return;
      }
      this.#target.dataset.scDisclosureTarget = to < from ? 'collapsed' : 'expanded';
      this.#run(from, to, () => this.#release());
    });
  }

  /** Apply the same appearance and accessibility motion policy to every disclosure trigger. */
  #canAnimate(root: HTMLElement, contentChange = false): boolean {
    return (
      (contentChange || root.hasAttribute('data-sc-style-node')) &&
      !this.#target.ownerDocument.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)')
        .matches &&
      typeof this.#target.animate === 'function'
    );
  }

  /** Retain the current extent while native mounting and autosizing establish the destination. */
  #hold(from: number, geometry?: DisclosureGeometry): void {
    this.#animation?.cancel();
    this.#animation = null;
    this.#target.dataset.scDisclosureLayout = geometry?.contentLayout ?? 'intrinsic';
    if (this.#height === null)
      this.#height = {
        value: this.#target.style.getPropertyValue('height'),
        priority: this.#target.style.getPropertyPriority('height'),
      };
    this.#target.style.height = `${String(from)}px`;
    if (this.#overflow === null) this.#overflow = this.#target.style.overflow;
    this.#target.style.overflow = 'clip';
    this.#target.dataset.scDisclosing = '';
  }

  /** Ignore native remounts that complete after a reversal or disposal. */
  #whenReady(revision: number, settle: DisclosureGeometry['settle'], ready: () => void): void {
    const current = (): void => {
      if (this.#revision === revision) ready();
    };
    if (settle) void settle().then(current);
    else current();
  }

  /** Publish and animate one final extent through the shared motion and masonry policy. */
  #run(from: number, to: number, finish: () => void): void {
    const animation = this.#target.animate(
      [{ height: `${String(from)}px` }, { height: `${String(to)}px` }],
      {
        duration: surfaceMotion.duration,
        easing: surfaceMotion.easing,
        fill: 'both',
      },
    );
    this.#animation = animation;
    publishDisclosureHeight(this.#target, to, animation);
    void animation.finished.then(
      () => {
        if (this.#animation !== animation) return;
        finish();
      },
      () => {
        // Reversal and disposal deliberately cancel the previous native animation.
      },
    );
  }

  /** Retain the latest requested native state when changing views interrupts presentation. */
  dispose(): void {
    this.#revision++;
    if (this.#desired !== null) this.#apply?.(this.#desired);
    this.#release();
  }

  /** Restore only the transient style owned by this disclosure lifetime. */
  #release(): void {
    this.#animation?.cancel();
    this.#animation = null;
    if (this.#height !== null) {
      this.#target.style.setProperty('height', this.#height.value, this.#height.priority);
      this.#height = null;
    }
    if (this.#overflow !== null) this.#target.style.overflow = this.#overflow;
    this.#overflow = null;
    this.#desired = null;
    this.#apply = null;
    this.#owner = null;
    delete this.#target.dataset.scDisclosing;
    delete this.#target.dataset.scDisclosureTarget;
    delete this.#target.dataset.scDisclosureLayout;
    publishDisclosureHeight(this.#target, null);
  }
}

/** Only whole-card collapse needs to measure the header and its surrounding borders. */
function collapsedHeight(root: HTMLElement): number {
  const header = root.querySelector<HTMLElement>(COMFY_NODE_HEADER);
  if (!header) return height(root);
  const wrapper = root.querySelector<HTMLElement>(COMFY_CARD_FIELDS.innerWrapper);
  const style = wrapper ? root.ownerDocument.defaultView?.getComputedStyle(wrapper) : null;
  return (
    height(header) +
    Number.parseFloat(style?.borderTopWidth || '0') +
    Number.parseFloat(style?.borderBottomWidth || '0')
  );
}

/** Read layout height in CSS units so graph camera zoom never distorts disclosure sizing. */
function height(element: HTMLElement): number {
  const computed = element.ownerDocument.defaultView?.getComputedStyle(element).height;
  const value = Number.parseFloat(computed || '');
  return Number.isFinite(value) ? value : element.offsetHeight;
}
