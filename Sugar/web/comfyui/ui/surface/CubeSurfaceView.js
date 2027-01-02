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
/** Compose one Cube face around host-rendered native node cards. */
import { projectNodeCards } from './NodeCardProjection.js';
import { NativeNodeCardHost } from './NativeNodeCardHost.js';
import { CubePreviewRailView } from './CubePreviewRailView.js';
import { CubePreviewDividerController } from './CubePreviewDividerController.js';
import { layoutCubeSurfaceDom } from './CubeSurfaceDomLayout.js';
import { NativeCardGeometryObserver } from './NativeCardGeometryObserver.js';
import { CubePreviewFrameResizePolicy } from './CubePreviewFrameResizePolicy.js';
import { CubeFaceHeaderView } from './CubeFaceHeaderView.js';
import { NativeCardPresentationOwner } from './NativeCardPresentationOwner.js';
import { COMPACT_MASONRY_CHANGE } from './masonry/CompactMasonryPreference.js';
/** Own DOM composition, actions, and responsive geometry for one Cube face. */
export class CubeSurfaceView {
    element;
    header;
    #document;
    #nodes;
    #graph;
    #cube;
    #readState;
    #onCardEnabledChange;
    #onPreviewFit;
    #onMinimumHeightChange;
    #cardHost;
    #headerView;
    #content;
    #masonry;
    #previewDivider;
    #previewRail;
    #previewView;
    #geometryObserver;
    #previewDividerController;
    #previewFrameResize = new CubePreviewFrameResizePolicy();
    #presentation = new NativeCardPresentationOwner(() => this.layout(this.#lastLayoutWidth));
    #cells = [];
    #visibleCards = [];
    #lastLayoutWidth = 1;
    /** The output rail's width while its divider is being dragged. */
    #draggedPreviewWidth = null;
    /** Build a Cube view without assuming ownership of Comfy's renderer service. */
    constructor(options) {
        this.#document = options.document;
        this.#document.addEventListener(COMPACT_MASONRY_CHANGE, this.#onCompactChange);
        this.#nodes = [...options.nodes];
        this.#graph = options.graph;
        this.#cube = options.cube;
        this.#readState = options.readState;
        this.#onCardEnabledChange = options.onCardEnabledChange;
        this.#onPreviewFit = options.onPreviewFit;
        this.#onMinimumHeightChange = options.onMinimumHeightChange ?? null;
        this.#cardHost = new NativeNodeCardHost(options.renderer);
        this.element = options.document.createElement('div');
        this.element.className = 'sugarcubes-cube-face';
        this.element.setAttribute('aria-label', `${options.identity.instanceTitle} Cube contents`);
        this.#headerView = new CubeFaceHeaderView({
            document: options.document,
            identity: options.identity,
            metadata: options.metadata ?? {},
            chromeActions: options.chromeActions ?? null,
        });
        this.header = this.#headerView.element;
        this.#content = options.document.createElement('div');
        this.#content.className = 'sugarcubes-cube-face__content';
        this.#content.dataset.cubeContent = '';
        this.#masonry = options.document.createElement('div');
        this.#masonry.className = 'sugarcubes-cube-face__masonry';
        this.#masonry.dataset.cubeMasonry = '';
        this.#masonry.style.position = 'relative';
        this.#previewRail = options.document.createElement('aside');
        this.#previewRail.className = 'sugarcubes-cube-face__preview';
        this.#previewRail.dataset.cubePreviewRail = '';
        this.#previewRail.setAttribute('aria-label', 'Cube output preview');
        this.#previewView = new CubePreviewRailView(this.#previewRail, options.previewActions ?? null);
        this.#previewDivider = options.document.createElement('button');
        this.#previewDivider.type = 'button';
        this.#previewDivider.className = 'sugarcubes-cube-face__preview-divider';
        this.#previewDivider.dataset.cubePreviewDivider = '';
        this.#previewDivider.setAttribute('aria-label', 'Resize Cube output preview');
        const windowRef = options.document.defaultView;
        this.#previewDividerController = windowRef
            ? new CubePreviewDividerController({
                element: this.#previewDivider,
                events: windowRef,
                getScale: options.getScale ?? (() => 1),
                onResize: (width, committed) => {
                    this.#draggedPreviewWidth = width;
                    this.layout(this.#lastLayoutWidth);
                    if (!committed)
                        return;
                    options.onPreviewResize(width);
                    this.#draggedPreviewWidth = null;
                },
            })
            : null;
        this.#content.append(this.#masonry, this.#previewDivider, this.#previewRail);
        this.element.append(this.header, this.#content);
        this.#geometryObserver = new NativeCardGeometryObserver(options.document, () => this.layout(this.#lastLayoutWidth));
        this.#renderCards(this.#projectCards());
    }
    /** Render current output and internal-node media into the dedicated rail. */
    renderPreview(snapshot) {
        return this.#previewView.render(snapshot);
    }
    /** Reconcile live action eligibility without rebuilding the mounted Cube face. */
    renderHeaderActions() {
        this.#headerView.renderActions();
    }
    /** Reserve only the boundary gutters backed by real Cube ports. */
    setPortGutterWidths(inputWidth, outputWidth) {
        this.element.style.setProperty('--sugarcubes-cube-input-gutter-width', `${String(Math.max(0, inputWidth))}px`);
        this.element.style.setProperty('--sugarcubes-cube-output-gutter-width', `${String(Math.max(0, outputWidth))}px`);
    }
    /** Reflow while assigning ordinary outer width changes to the preview rail. */
    layout(width) {
        const safeWidth = Number.isFinite(width) ? Math.max(1, width) : 1;
        this.#lastLayoutWidth = safeWidth;
        if (this.#presentation.borrowed)
            return;
        const state = this.#readState();
        if (this.#draggedPreviewWidth !== null)
            state.preview.width = this.#draggedPreviewWidth;
        let result = this.#applyLayout(safeWidth, state);
        const resizedPreviewWidth = this.#previewFrameResize.resolve({
            frameWidth: safeWidth,
            previewWidth: result.previewWidth,
            range: result.previewWidthRange,
            active: result.previewResizable,
        });
        if (Math.abs(resizedPreviewWidth - result.previewWidth) >= 0.5) {
            state.preview.width = resizedPreviewWidth;
            result = this.#applyLayout(safeWidth, state);
            this.#onPreviewFit(resizedPreviewWidth);
        }
        if (result.minimumHeight !== null) {
            this.#onMinimumHeightChange?.(result.minimumHeight);
        }
        this.#previewDividerController?.setGeometry(result.previewWidth, result.previewWidthRange, result.previewResizable);
        this.#previewView.reflow();
    }
    /** Apply one DOM layout pass without owning allocation policy. */
    #applyLayout(width, state) {
        return layoutCubeSurfaceDom({
            width,
            state,
            cards: this.#visibleCards,
            cells: this.#cells,
            content: this.#content,
            masonry: this.#masonry,
            previewDivider: this.#previewDivider,
            previewRail: this.#previewRail,
        });
    }
    /** Remove native card mounts owned by this view. */
    dispose() {
        this.#document.removeEventListener(COMPACT_MASONRY_CHANGE, this.#onCompactChange);
        this.#headerView.dispose();
        this.#previewDividerController?.dispose();
        this.#previewView.dispose();
        this.#geometryObserver.dispose();
        this.#presentation.dispose();
        this.#cardHost.dispose();
    }
    /** Repack native cards without changing persisted Cube-face spacing. */
    #onCompactChange = () => this.layout(this.#lastLayoutWidth);
    /**
     * Show the saved choice of every card's switch, whoever changed it. A change that leaves the
     * face's cards as they are refreshes the mounted cards in place: every other card keeps its
     * controls. Only a change to which cards the face shows mounts them again.
     */
    refreshCards() {
        const next = this.#projectCards();
        if (sameSwitches(this.#visibleCards, next))
            return;
        if (sameMountedCards(this.#visibleCards, next)) {
            this.#visibleCards = next;
            this.#cardHost.refresh(next);
            this.#headerView.renderActions();
        }
        else
            this.#renderCards(next);
        this.layout(this.#lastLayoutWidth);
    }
    /** Project the cards the face shows from the shared presentation policy. */
    #projectCards() {
        return projectNodeCards(this.#nodes, this.#readState(), this.#graph, this.#cube).filter((card) => card.visible);
    }
    /** Mount the exact native cards of one projection. */
    #renderCards(cards) {
        this.#presentation.reset([]);
        this.#visibleCards = cards;
        this.#cells = this.#cardHost.mount(this.#masonry, this.#visibleCards, this.#onCardEnabledChange);
        this.#geometryObserver.observe(this.#cells);
        this.#presentation.reset(this.#cells);
        this.#headerView.renderActions();
    }
}
/** Whether every card of two projections is switched the same way. */
function sameSwitches(shown, next) {
    return (shown.length === next.length &&
        shown.every((card, index) => {
            const other = next[index];
            return other?.id === card.id && other.enabled === card.enabled;
        }));
}
/** Whether two projections mount the same native cards with the same header accessories. */
function sameMountedCards(mounted, next) {
    return (mounted.length === next.length &&
        mounted.every((card, index) => {
            const other = next[index];
            const sources = card.widgetSources ?? [];
            const otherSources = other?.widgetSources ?? [];
            return (other !== undefined &&
                other.id === card.id &&
                other.node === card.node &&
                other.showActivationControl === card.showActivationControl &&
                (other.prompt === true) === (card.prompt === true) &&
                (other.columnSpan ?? 1) === (card.columnSpan ?? 1) &&
                sources.length === otherSources.length &&
                sources.every((source, at) => source.node === otherSources[at]?.node));
        }));
}
