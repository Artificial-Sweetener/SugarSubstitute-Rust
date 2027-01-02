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
/** Own the continuous scroll surface and measured native card placement. */
import { COMFY_WHEEL_ATTRIBUTE } from '../../core/ComfyWheelCapture.js';
import { masonrySupplementCards } from './MasonrySupplementBoundary.js';
import { WorkflowMasonryRemountQueue } from './WorkflowMasonryRemountQueue.js';
import { NativeCardGeometryObserver } from '../NativeCardGeometryObserver.js';
import { ensureCubeSurfaceStyles } from '../CubeSurfaceStyles.js';
import { computeWorkflowMasonry, } from './WorkflowMasonryLayout.js';
import { previewMasonrySections } from './WorkflowMasonryPreview.js';
import { WorkflowMasonrySectionView, } from './WorkflowMasonrySectionView.js';
import { SurfaceMotion } from '../motion/SurfaceMotion.js';
import { MasonryMountingSpace } from './MasonryMountingSpace.js';
import { MasonryStackInsetMotion } from './MasonryStackInsetMotion.js';
import { SurfacePresentationBoundary } from '../motion/SurfacePresentationBoundary.js';
import { prepareNativePresentation } from '../NativePresentationReady.js';
import { whenPromptEditorsPresented } from '../../prompt_editor/PromptEditorSurface.js';
import { subscribeMasonryPacking } from './MasonryPacking.js';
import { measureNativeCardPresentationSources, restoreNativeCardPresentations, } from '../NativeCardPresentationOwner.js';
import { MASONRY_STACK_GAP, markMasonryMounted } from './WorkflowMasonryStyles.js';
import { DISCLOSURE_LAYOUT_EVENT, DisclosureTimeline, measureDisclosureCardHeight, } from '../motion/DisclosureLayout.js';
/** Counts masonry surfaces so each has its own identifier, including two that overlap. */
let masonrySurfaces = 0;
/** Retain shared Cube presentation while measuring only masonry geometry. */
export class WorkflowMasonryView {
    element;
    backdrop;
    /**
     * A hidden element that follows the surface in its container, as another follows the content
     * inside the surface.
     *
     * The browser restyles an element's whole subtree when it starts or stops being its parent's
     * last child. Scrollbar layers and the Cube stack are appended and removed beside the cards
     * while the masonry is up; with something empty always last, neither the surface nor its
     * content ever changes place and the cards are left alone.
     */
    tail;
    #content;
    #overrideSlot;
    #options;
    #views = new Map();
    #geometry;
    #remounts;
    #motion = new SurfaceMotion();
    #stackInset = new MasonryStackInsetMotion();
    #mountingSpace;
    #stopPacking;
    #presentation;
    #sections;
    #generation = 0;
    #disposed = false;
    #mounting = true;
    #transitioning = false;
    #pendingLayout = false;
    #disclosureQueued = null;
    #resizePrompts = null;
    #searchCards = null;
    #previewCubeOrder = null;
    /** Prepare a continuous surface whose sections share existing Cube presentation owners. */
    constructor(options) {
        ensureCubeSurfaceStyles(options.document);
        this.#options = options;
        this.#presentation = new SurfacePresentationBoundary(options.document);
        this.#sections = options.sections;
        this.backdrop = options.document.createElement('div');
        this.backdrop.className = 'sugarcubes-workflow-masonry__backdrop';
        this.backdrop.style.opacity = '0';
        this.backdrop.setAttribute('aria-hidden', 'true');
        this.element = options.document.createElement('section');
        this.element.className = 'sugarcubes-workflow-masonry';
        // Named while still empty: an identifier given to a surface full of cards restyles them all,
        // and the scrollbar skin names any scroll container that has none.
        this.element.id = `sc-workflow-masonry-${String(++masonrySurfaces)}`;
        this.element.style.opacity = '1';
        this.element.dataset.scMasonryPreparing = '';
        this.element.setAttribute('aria-label', 'Workflow masonry');
        // Comfy's ancestor capture handler checks this before forwarding wheel input to the graph.
        this.element.setAttribute(COMFY_WHEEL_ATTRIBUTE, 'true');
        this.element.tabIndex = 0;
        this.element.addEventListener('wheel', this.#onWheel, { passive: false });
        this.element.addEventListener(DISCLOSURE_LAYOUT_EVENT, this.#onDisclosureLayout);
        options.document.addEventListener('pointerdown', this.#onInteraction, true);
        options.document.addEventListener('keydown', this.#onInteraction, true);
        this.#stopPacking = subscribeMasonryPacking(options.document, () => this.#requestLayout());
        this.#content = options.document.createElement('div');
        this.#content.className = 'sugarcubes-workflow-masonry__content';
        this.#overrideSlot = options.document.createElement('div');
        this.#overrideSlot.className = 'sc-plugin-overrides-slot';
        this.element.append(this.#overrideSlot, this.#content, trailing(options.document));
        this.tail = trailing(options.document);
        this.#mountingSpace = new MasonryMountingSpace(this.#content);
        this.#geometry = new NativeCardGeometryObserver(options.document, () => {
            if (!this.#mounting)
                this.#requestLayout();
        }, (entries) => !this.#mounting && !this.#transitioning && !!this.#resizePrompts?.(entries));
        this.#remounts = new WorkflowMasonryRemountQueue(() => this.#options.getSources?.() ?? new Map(), () => {
            if (this.#mounting || this.element.hasAttribute('data-sc-masonry-preparing'))
                return;
            this.#geometry.request();
            this.#options.onCardsChanged?.();
        });
    }
    /** Read original source geometry before attaching the new surface or changing graph interaction. */
    prepareSources() {
        const sources = this.#options.getSources?.() ?? new Map();
        measureNativeCardPresentationSources(sources.values());
        return sources;
    }
    /** Mount native controls through the same path used for subsequent presentation changes. */
    mountCards(renderer, sources = this.prepareSources()) {
        prepareNativePresentation(this.element);
        return this.refresh(this.#sections, renderer, sources);
    }
    /** Retain section headers and open menus while reconciling card decisions in small batches. */
    async refresh(sections, renderer, sources = this.#options.getSources?.() ?? new Map()) {
        if (this.#disposed)
            return;
        const generation = ++this.#generation;
        this.#mounting = true;
        this.#resizePrompts = null;
        this.#sections = sections;
        this.#previewCubeOrder = null;
        const ids = new Set(sections.map((section) => section.id));
        for (const [id, view] of this.#views) {
            if (!ids.has(id)) {
                this.#motion.forget(view.header);
                view.dispose();
                this.#views.delete(id);
            }
        }
        const options = this.#layoutOptions();
        const pending = [];
        let projectionOrder = 0;
        for (const section of sections) {
            let view = this.#views.get(section.id);
            if (!view) {
                view = new WorkflowMasonrySectionView(section, {
                    content: this.#content,
                    cardState: this.#options.cardState,
                    openCube: this.#options.openCube,
                    motion: this.#motion,
                    requestRemount: (id, rebind) => this.#remounts.request(id, rebind),
                });
                this.#views.set(section.id, view);
            }
            pending.push(...view.prepare(section, renderer, sources));
            for (const card of section.cards) {
                const cell = view.cells.get(card.id);
                if (cell)
                    cell.dataset.scProjectionOrder = String(projectionOrder++);
            }
        }
        this.#content.querySelector('.sugarcubes-workflow-masonry__empty')?.remove();
        if (sections.length === 0) {
            const empty = this.#content.ownerDocument.createElement('p');
            empty.className = 'sugarcubes-workflow-masonry__empty';
            empty.textContent = 'Add nodes to your workflow to see them here.';
            this.#content.append(empty);
        }
        this.#reserveColumns(options);
        this.#mountingSpace.follow(options.availableWidth, () => this.#reserveColumns(this.#layoutOptions()));
        let nativeMounts = 0;
        for (let index = 0; index < pending.length; index += 1) {
            if (this.#disposed || generation !== this.#generation)
                return;
            const item = pending[index];
            item?.mount();
            if (item?.requiresNativeMount)
                nativeMounts += 1;
            if (item?.requiresNativeMount && nativeMounts % 6 === 0 && index + 1 < pending.length) {
                await new Promise((resolve) => {
                    const windowRef = this.element.ownerDocument.defaultView;
                    if (windowRef?.requestAnimationFrame)
                        windowRef.requestAnimationFrame(() => resolve());
                    else
                        queueMicrotask(resolve);
                });
            }
        }
        if (this.#disposed || generation !== this.#generation)
            return;
        await whenPromptEditorsPresented(this.element);
        if (this.#disposed || generation !== this.#generation)
            return;
        this.#mounting = false;
        this.#mountingSpace.release();
        this.#geometry.observe([
            this.element,
            this.#overrideSlot,
            ...[...this.#views.values()].flatMap((view) => [...view.cells.values()]),
        ]);
        this.#requestLayout();
    }
    /** Pack visible cards into section runs using one shared column width. */
    layout(motion = true) {
        if (this.#disposed)
            return;
        if (this.#transitioning) {
            this.#pendingLayout = true;
            return;
        }
        const options = this.#layoutOptions();
        const sections = this.#layoutSections();
        const measure = () => computeWorkflowMasonry(sections.map((section) => ({
            id: section.id,
            cards: section.cards
                .filter((card) => card.visible && this.#searchVisible(card.id))
                .map((card) => ({
                id: card.id,
                columnSpan: card.columnSpan,
                height: this.#measureCard(section.id, card.id),
            })),
        })), options);
        const cells = this.cards();
        const initial = measure();
        const widthChanged = this.#assignWidths(initial);
        const { resize, ...result } = widthChanged ? measure() : initial;
        const prompts = new Map();
        for (const section of sections) {
            for (const card of section.cards) {
                const cell = cells.get(card.id);
                if (cell && card.prompt && card.visible && this.#searchVisible(card.id))
                    prompts.set(cell, card.id);
            }
        }
        this.#resizePrompts = (entries) => {
            const heights = new Map();
            for (const entry of entries) {
                const id = prompts.get(entry.target);
                const height = entry.borderBoxSize[0]?.blockSize;
                if (!id || height === undefined)
                    return false;
                heights.set(id, height);
            }
            const changes = resize(heights);
            if (changes.sections.length)
                this.#place(changes, cells, options.availableWidth, false);
            return true;
        };
        this.#place(result, cells, options.availableWidth, motion);
    }
    /** Commit section coordinates, native cards and scroll extent with one motion policy. */
    #place(result, cells, width, animate) {
        const placements = [];
        for (const section of result.sections) {
            const header = this.#views.get(section.id)?.header;
            if (header) {
                header.dataset.masonryY = String(section.y);
                header.dataset.masonryHeight = String(section.height);
                header.style.setProperty('--sc-masonry-section-height', `${section.height}px`);
                placements.push({
                    element: header,
                    rectangle: {
                        x: 0,
                        y: section.y,
                        width,
                        height: 36,
                    },
                });
            }
        }
        for (const card of result.placements) {
            const cell = cells.get(card.id);
            if (cell)
                placements.push({ element: cell, rectangle: card });
        }
        this.#motion.place(placements, animate);
        this.#motion.resizeHeight(this.#content, Math.max(result.height, 120), animate);
        this.element.dispatchEvent(new CustomEvent('sc-masonry-layout'));
    }
    /** Expose the lifecycle-owned projection without rediscovering graph candidates from presentation events. */
    get sections() {
        return this.#sections;
    }
    /**
     * Reserve rail space through ordinary layout so native controls animate rather than remount.
     * Beside an expanded stack the masonry leaves its own card gap rather than its inline padding.
     */
    setStackWidth(width, motion, expanded = false) {
        if (!Number.isFinite(width) || width < 0)
            throw new TypeError('Cube stack width must be finite and nonnegative.');
        if (expanded && width > 0)
            this.element.style.setProperty('--sc-masonry-stack-gap', MASONRY_STACK_GAP);
        else
            this.element.style.removeProperty('--sc-masonry-stack-gap');
        this.#stackInset.set(this.element, this.#content, width, motion, () => this.#requestLayout());
    }
    /** Preview an exact section permutation through existing compositor motion without editing workflow state. */
    previewCubeOrder(sectionIds) {
        previewMasonrySections(this.#sections, sectionIds);
        this.#previewCubeOrder = sectionIds === null ? null : [...sectionIds];
        this.#requestLayout();
    }
    /** Accept canonical reading order while retaining every mounted section and native control. */
    setCubeOrder(sectionIds) {
        const current = this.#sections
            .filter((section) => section.cube !== null)
            .map((section) => section.id);
        if (current.every((id, index) => id === sectionIds[index]) &&
            current.length === sectionIds.length)
            return;
        this.#sections = [...previewMasonrySections(this.#sections, sectionIds)];
        this.#requestLayout();
    }
    /** Return identified mounted cells for scoped native-field adapters. */
    cards() {
        return new Map([...this.#views.values()].flatMap((view) => [...view.cells]));
    }
    /** Pack finder-visible cards without changing persistent node visibility or native mount identity. */
    setSearchCards(cards, remeasure = false) {
        const same = cards === this.#searchCards ||
            (cards !== null &&
                this.#searchCards !== null &&
                cards.size === this.#searchCards.size &&
                [...cards].every((id) => this.#searchCards?.has(id)));
        if (same && !remeasure)
            return;
        this.#searchCards = cards;
        for (const view of this.#views.values()) {
            let visible = false;
            for (const [id, cell] of view.cells) {
                const shown = this.#searchVisible(id);
                cell.toggleAttribute('data-sc-search-card-hidden', !shown);
                visible ||= shown;
            }
            view.header.toggleAttribute('data-sc-search-card-hidden', cards !== null && !visible);
        }
        this.#requestLayout();
    }
    /** Keep empty filtered sections out of packing while retaining their actual mounted headers. */
    #layoutSections() {
        const sections = previewMasonrySections(this.#sections, this.#previewCubeOrder);
        return this.#searchCards === null
            ? sections
            : sections.filter((section) => section.cards.some((card) => card.visible && this.#searchVisible(card.id)));
    }
    /** Resolve the transient finder mask independently of policy visibility. */
    #searchVisible(id) {
        return this.#searchCards === null || this.#searchCards.has(id);
    }
    /** Read container constraints once before any card width writes. */
    #layoutOptions() {
        const gap = Number.parseFloat(getComputedStyle(this.element).getPropertyValue('--sugarcubes-masonry-gap'));
        return {
            availableWidth: Math.max(1, this.#content.clientWidth),
            minimumColumnWidth: Number.parseFloat(getComputedStyle(this.element).getPropertyValue('--sugarcubes-masonry-column-width')) || 320,
            gap: Number.isFinite(gap) ? Math.max(0, gap) : 12,
        };
    }
    /** Give each card the width of its column before its height is known. */
    #reserveColumns(options) {
        this.#assignWidths(computeWorkflowMasonry(this.#sections.map((section) => ({
            id: section.id,
            cards: section.cards
                .filter((card) => card.visible)
                .map((card) => ({
                id: card.id,
                columnSpan: card.columnSpan,
                height: 36,
            })),
        })), options));
    }
    /** Establish native control widths before mount so text and sliders measure their final columns. */
    #assignWidths(layout) {
        const cells = new Map([...this.#views.values()].flatMap((view) => [...view.cells]));
        let changed = false;
        for (const card of layout.placements) {
            const cell = cells.get(card.id);
            const width = `${String(card.width)}px`;
            if (cell && cell.style.width !== width) {
                cell.style.width = width;
                changed = true;
            }
        }
        return changed;
    }
    /** Use settled disclosure geometry so neighbors share one smooth destination transition. */
    #measureCard(sectionId, cardId) {
        const cell = this.#views.get(sectionId)?.cells.get(cardId);
        return cell ? measureDisclosureCardHeight(cell) : 36;
    }
    /** Pack simultaneous disclosures before the browser samples the first height keyframe. */
    #onDisclosureLayout = (event) => {
        if (this.#mounting)
            return;
        const pending = this.#disclosureQueued;
        this.#disclosureQueued =
            event instanceof CustomEvent && event.detail instanceof DisclosureTimeline
                ? event.detail
                : (pending ?? true);
        if (pending)
            return;
        queueMicrotask(() => {
            const motion = this.#disclosureQueued;
            this.#disclosureQueued = null;
            if (!this.#mounting && !this.#disposed && motion)
                this.#requestLayout(motion);
        });
    };
    /** Coalesce initial native styling into the single endpoint layout that starts assembly. */
    #requestLayout(motion = true) {
        if (this.element.hasAttribute('data-sc-masonry-preparing'))
            this.#pendingLayout = true;
        else
            this.layout(motion);
    }
    /** Freeze scroll coordinates during card travel and keep wheel input inside the native surface. */
    #onWheel = (event) => {
        if (this.#transitioning)
            event.preventDefault();
        event.stopPropagation();
    };
    /** Navigate by stable section identity for shared Cube stack navigation. */
    scrollToSection(id) {
        const header = this.#views.get(id)?.header;
        if (header)
            this.element.scrollTo({
                top: header.offsetTop +
                    Number(header.dataset.masonryY ?? 0) +
                    (this.#overrideSlot.childElementCount
                        ? this.#content.offsetTop - this.#overrideSlot.offsetTop
                        : 0),
                behavior: this.#options.document.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches
                    ? 'instant'
                    : 'smooth',
            });
    }
    /** Expose complete painted cells after SurfaceMotion commits their settled placements. */
    transitionCards() {
        return [
            ...masonrySupplementCards(this.element),
            ...[...this.#views.values()].flatMap((view) => [...view.cells].flatMap(([id, cell]) => {
                return cell.querySelector('.sugarcubes-cube-face__native-card-mount')
                    ? [{ id, cell }]
                    : [];
            })),
        ];
    }
    /** Wait for native mount or restored graph styles before measuring animation endpoints. */
    settlePresentation() {
        if (this.element.hasAttribute('data-sc-masonry-preparing')) {
            prepareNativePresentation(this.element);
            return this.#presentation.settled(1);
        }
        return this.#stackInset.settled().then(() => {
            if (!this.#disposed)
                return this.#presentation.settled();
        });
    }
    /** Hold assembly endpoints and keep restored hydration instantaneous until the next user intent. */
    setTransitioning(transitioning, animateLayout = true) {
        if (transitioning && !this.#transitioning) {
            this.element.scrollTo?.({ top: this.element.scrollTop, behavior: 'instant' });
            if (this.#pendingLayout || this.element.hasAttribute('data-sc-masonry-preparing')) {
                this.#pendingLayout = false;
                this.layout();
            }
            this.#motion.finishAnimations();
        }
        this.#transitioning = transitioning;
        if (!transitioning && animateLayout)
            this.#motion.settle();
        if (!transitioning && this.#pendingLayout) {
            this.#pendingLayout = false;
            this.layout();
        }
    }
    /** Enable subsequent responsive and disclosure motion after the restored view receives user intent. */
    #onInteraction = () => {
        if (!this.#transitioning && !this.element.hasAttribute('data-sc-masonry-preparing'))
            this.#motion.settle();
    };
    /** Release observers and native mounts before restoring singleton custom widgets. */
    dispose() {
        if (this.#disposed)
            return;
        this.#disposed = true;
        this.#options.document.removeEventListener('pointerdown', this.#onInteraction, true);
        this.#options.document.removeEventListener('keydown', this.#onInteraction, true);
        this.#stopPacking();
        this.element.removeEventListener(DISCLOSURE_LAYOUT_EVENT, this.#onDisclosureLayout);
        this.element.removeEventListener('wheel', this.#onWheel);
        this.#generation += 1;
        this.#remounts.dispose();
        this.#mountingSpace.release();
        this.#geometry.dispose();
        this.#resizePrompts = null;
        this.#presentation.cancel();
        this.#motion.dispose();
        this.#stackInset.dispose();
        restoreNativeCardPresentations(this.element.querySelectorAll('.sugarcubes-cube-face__node-card'));
        for (const view of this.#views.values())
            view.dispose();
        this.#views.clear();
        const parent = this.element.parentElement;
        this.element.remove();
        this.backdrop.remove();
        this.tail.remove();
        if (parent)
            markMasonryMounted(parent);
    }
}
/** Create an empty element that takes no part in layout, to stay last among its siblings. */
function trailing(document) {
    const tail = document.createElement('div');
    tail.className = 'sugarcubes-workflow-masonry__tail';
    tail.hidden = true;
    return tail;
}
