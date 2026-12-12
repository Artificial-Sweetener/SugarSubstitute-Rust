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
/** Route only custom Nodes 1.0 face interactions around native node ownership. */

import { routeMenus } from '../menus/MenuDispatcher.js';
import type { ComfyTransformHost } from '../types/graph.js';
import {
  comfyCanvasTransform,
  comfyCanvasZoom,
  optionalComfyCanvasOffset,
} from '../core/ComfyCanvasTransform.js';
import { redrawComfyCanvas } from '../graph/ComfyGraphRedraw.js';
import { comfyDrawingElement, type ComfyDrawingSurface } from '../graph/ComfyDrawingSurface.js';
import { comfyNodePosition } from '../graph/ComfyNodePosition.js';
import { comfyNodeSize, resizeComfyCubeFrame } from '../graph/ComfyNodeSize.js';
import { writeComfyVector } from '../graph/VectorUtils.js';
import { resizeCubeFrame, type CubeResizeEdge } from '../cube/geometry/CubeResizeGeometry.js';
import type { CubeNode } from '../cube/node/ComfyCubeNodeFactory.js';
import type { Vec2 } from '../types/common.js';
import type { ComfyCanvas, ComfyNode } from '../types/graph.js';
import type { CubePreviewActions } from './CubePreviewActions.js';
import type { CubePreviewSnapshot } from './CubePreviewModel.js';
import { clampCubePreviewWidth } from './CubePreviewResizeGeometry.js';
import {
  layoutCubeCanvasPreviewSections,
  type CubeCanvasPreviewItemLayout,
} from './CubePreviewSections.js';
import type {
  ComfyLiteGraphWidgetInteraction,
  LiteGraphWidgetPointerSession,
} from './ComfyLiteGraphWidgetInteraction.js';
import {
  containsCubeCanvasPoint,
  type CubeCanvasLayout,
  type CubeCanvasPort,
  type CubeCanvasResizeHandle,
} from './CubeCanvasLayout.js';
import {
  dispatchCubeFaceTitlebarAction,
  resolveCubeFaceTitlebarActions,
  type CubeFaceChromeActions,
  type CubeFaceTitlebarActionKey,
} from './CubeFaceChromeActions.js';
import { requireCubeIdentity } from '../cube/node/ComfyCubeNodeFactory.js';
import { buildCubeFaceChromeMetadata } from '../cube/node/CubeNodeAuthoringCandidate.js';

const BOUNDARY_PORT_HIT_RADIUS = 12;

export type LiteGraphCubeNodeInteractionCanvas = ComfyDrawingSurface &
  Pick<ComfyCanvas, 'setDirty' | 'convertCanvasToOffset'> &
  ComfyTransformHost;

export interface LiteGraphCubeNodeInteractionHistory {
  beforeChange?(): void;
  afterChange?(): void;
  setDirtyCanvas?(foreground?: boolean, background?: boolean): void;
}

export interface LiteGraphCubeNodeInteractionItem {
  node: CubeNode;
  layout: CubeCanvasLayout;
  preview?: CubePreviewSnapshot | null;
}

export interface ComfyLiteGraphCubeNodeInteractionOptions {
  canvas: LiteGraphCubeNodeInteractionCanvas;
  history: LiteGraphCubeNodeInteractionHistory;
  widgetInteraction: ComfyLiteGraphWidgetInteraction;
  getItems(): readonly LiteGraphCubeNodeInteractionItem[];
  chromeActions?: CubeFaceChromeActions | null;
  previewActions?: CubePreviewActions | null;
  onEdit(node: CubeNode): void;
  onCardActivationChange(node: CubeNode, internalNode: ComfyNode, enabled: boolean): void;
  onPreviewWidthChange?(node: CubeNode, width: number): void;
  onGeometryChange?(node: CubeNode): void;
}

type PointerSession =
  | {
      kind: 'resize';
      pointerId: number;
      node: CubeNode;
      edge: CubeResizeEdge;
      startPoint: Vec2;
      startPosition: Vec2;
      startSize: Vec2;
      minimumSize: Vec2;
    }
  | {
      kind: 'preview-resize';
      pointerId: number;
      node: CubeNode;
      startPoint: Vec2;
      startWidth: number;
      range: CubeCanvasLayout['previewWidthRange'];
    }
  | {
      kind: 'widget';
      pointerId: number;
      card: CubeCanvasLayout['cards'][number];
      session: LiteGraphWidgetPointerSession;
    };

/** Own custom face actions while native canvas code owns the parent node. */
export class ComfyLiteGraphCubeNodeInteraction {
  readonly #canvas: LiteGraphCubeNodeInteractionCanvas;
  readonly #eventRoot: Document;
  readonly #history: LiteGraphCubeNodeInteractionHistory;
  readonly #widgetInteraction: ComfyLiteGraphWidgetInteraction;
  readonly #getItems: () => readonly LiteGraphCubeNodeInteractionItem[];
  readonly #chromeActions: CubeFaceChromeActions | null;
  readonly #previewActions: CubePreviewActions | null;
  readonly #onEdit: (node: CubeNode) => void;
  readonly #onCardActivationChange: (
    node: CubeNode,
    internalNode: ComfyNode,
    enabled: boolean,
  ) => void;
  readonly #onPreviewWidthChange: (node: CubeNode, width: number) => void;
  readonly #onGeometryChange: (node: CubeNode) => void;
  #session: PointerSession | null = null;
  #appliedCursor: string | null = null;

  /** Bind focused face hit testing ahead of LiteGraph's native node handlers. */
  constructor(options: ComfyLiteGraphCubeNodeInteractionOptions) {
    this.#canvas = options.canvas;
    this.#eventRoot = comfyDrawingElement(options.canvas).ownerDocument;
    this.#history = options.history;
    this.#widgetInteraction = options.widgetInteraction;
    this.#getItems = options.getItems;
    this.#chromeActions = options.chromeActions ?? null;
    this.#previewActions = options.previewActions ?? null;
    this.#onEdit = options.onEdit;
    this.#onCardActivationChange = options.onCardActivationChange;
    this.#onPreviewWidthChange = options.onPreviewWidthChange ?? (() => undefined);
    this.#onGeometryChange = options.onGeometryChange ?? (() => undefined);
    this.#eventRoot.addEventListener('pointerdown', this.#handlePointerDown, true);
    comfyDrawingElement(options.canvas).addEventListener(
      'pointermove',
      this.#handlePointerMove,
      true,
    );
    comfyDrawingElement(options.canvas).addEventListener('pointerup', this.#handlePointerUp, true);
    comfyDrawingElement(options.canvas).addEventListener(
      'pointercancel',
      this.#handlePointerCancel,
      true,
    );
    this.#releaseMenu?.();
    this.#releaseMenu = routeMenus(this.#eventRoot, 'card', this.#handleContextMenu);
    comfyDrawingElement(options.canvas).addEventListener('dblclick', this.#handleDoubleClick, true);
  }

  /** Release capture listeners and close any pending resize history transaction. */
  dispose(): void {
    if (this.#session?.kind === 'resize' || this.#session?.kind === 'preview-resize') {
      this.#history.afterChange?.();
    }
    this.#session = null;
    this.#eventRoot.removeEventListener('pointerdown', this.#handlePointerDown, true);
    comfyDrawingElement(this.#canvas).removeEventListener(
      'pointermove',
      this.#handlePointerMove,
      true,
    );
    comfyDrawingElement(this.#canvas).removeEventListener('pointerup', this.#handlePointerUp, true);
    comfyDrawingElement(this.#canvas).removeEventListener(
      'pointercancel',
      this.#handlePointerCancel,
      true,
    );
    this.#releaseMenu?.();
    this.#releaseMenu = undefined;
    comfyDrawingElement(this.#canvas).removeEventListener(
      'dblclick',
      this.#handleDoubleClick,
      true,
    );
  }

  /** Consume only Cube-owned actions, embedded widgets, and eight-way resizing. */
  readonly #handlePointerDown = (event: PointerEvent): void => {
    if (event.target !== comfyDrawingElement(this.#canvas)) return;
    const point = this.#graphPoint(event);
    if (!point) return;
    const item = this.#itemAt(point);
    if (!item) return;
    if (event.button === 2) {
      const previewItem = findPreviewItem(item, point);
      if (previewItem && this.#previewActions) this.#consume(event);
      return;
    }
    if (event.button !== 0) return;
    if (item.layout.previewDivider && containsCubeCanvasPoint(item.layout.previewDivider, point)) {
      this.#consume(event);
      this.#history.beforeChange?.();
      this.#session = {
        kind: 'preview-resize',
        pointerId: event.pointerId,
        node: item.node,
        startPoint: point,
        startWidth: item.layout.preview?.width ?? item.layout.previewWidthRange.minimum,
        range: item.layout.previewWidthRange,
      };
      comfyDrawingElement(this.#canvas).setPointerCapture?.(event.pointerId);
      return;
    }
    const previewItem = findPreviewItem(item, point);
    if (
      previewItem?.revealAction &&
      this.#previewActions?.reveal &&
      containsCubeCanvasPoint(previewItem.revealAction, point)
    ) {
      this.#consume(event);
      this.#previewActions.reveal(previewItem.item);
      return;
    }
    if (
      previewItem &&
      this.#previewActions &&
      containsCubeCanvasPoint(previewItem.downloadAction, point)
    ) {
      this.#consume(event);
      this.#previewActions.download(previewItem.item);
      return;
    }
    const resizeHandle = findResizeHandle(item.layout, point);
    if (resizeHandle) {
      this.#consume(event);
      this.#history.beforeChange?.();
      this.#session = {
        kind: 'resize',
        pointerId: event.pointerId,
        node: item.node,
        edge: resizeHandle.edge,
        startPoint: point,
        startPosition: [
          Number(comfyNodePosition(item.node)[0]),
          Number(comfyNodePosition(item.node)[1]),
        ],
        startSize: [Number(comfyNodeSize(item.node)[0]), Number(comfyNodeSize(item.node)[1])],
        minimumSize: [...item.layout.minimumSize],
      };
      comfyDrawingElement(this.#canvas).setPointerCapture?.(event.pointerId);
      return;
    }
    if (containsCubeCanvasPoint(item.layout.editAction, point)) {
      this.#consume(event);
      this.#onEdit(item.node);
      return;
    }
    const titlebarAction = this.#titlebarActionAt(item, point);
    if (titlebarAction) {
      this.#consume(event);
      dispatchCubeFaceTitlebarAction(
        titlebarAction,
        buildCubeFaceChromeMetadata(item.node),
        this.#chromeActions,
        {
          left: event.clientX,
          top: event.clientY,
          right: event.clientX,
          bottom: event.clientY,
        },
      );
      return;
    }
    const card = item.layout.cards.find((candidate) =>
      containsCubeCanvasPoint(candidate.rect, point),
    );
    if (!card) return;
    if (card.activationAction && containsCubeCanvasPoint(card.activationAction, point)) {
      this.#consume(event);
      this.#onCardActivationChange(item.node, card.node, !card.enabled);
      return;
    }
    const session = this.#beginWidget(card, event, point);
    if (!session) return;
    this.#consume(event);
    this.#session = { kind: 'widget', pointerId: event.pointerId, card, session };
    comfyDrawingElement(this.#canvas).setPointerCapture?.(event.pointerId);
  };

  /** Update an active embedded widget or Cube-node resize. */
  readonly #handlePointerMove = (event: PointerEvent): void => {
    const point = this.#graphPoint(event);
    const session = this.#session;
    if (!session) {
      this.#syncCursor(point);
      return;
    }
    if (session.pointerId !== event.pointerId || !point) return;
    this.#consume(event);
    if (session.kind === 'widget') {
      const [x, y] = childGraphPoint(session.card, point);
      session.session.move(event, x, y);
      this.#markDirty();
      return;
    }
    if (session.kind === 'preview-resize') {
      const width = clampCubePreviewWidth(
        session.startWidth - (point[0] - session.startPoint[0]),
        session.range,
      );
      this.#onPreviewWidthChange(session.node, width);
      this.#markDirty();
      return;
    }
    const frame = resizeCubeFrame({
      edge: session.edge,
      startPosition: session.startPosition,
      startSize: session.startSize,
      delta: [point[0] - session.startPoint[0], point[1] - session.startPoint[1]],
      minimumSize: session.minimumSize,
    });
    writeComfyVector(comfyNodePosition(session.node), frame.position);
    resizeComfyCubeFrame(session.node, frame.size);
    this.#onGeometryChange(session.node);
    this.#markDirty();
  };

  /** Complete one focused pointer session. */
  readonly #handlePointerUp = (event: PointerEvent): void => {
    this.#finish(event, false);
  };

  /** Cancel one focused pointer session. */
  readonly #handlePointerCancel = (event: PointerEvent): void => {
    this.#finish(event, true);
  };

  /** Open Comfy's media actions when a Cube output preview owns the click. */
  #releaseMenu: (() => void) | undefined;
  readonly #handleContextMenu = (event: MouseEvent): void => {
    if (event.target !== comfyDrawingElement(this.#canvas)) return;
    if (!this.#previewActions) return;
    const point = this.#graphPoint(event);
    if (!point) return;
    const item = this.#itemAt(point);
    if (!item) return;
    const previewItem = findPreviewItem(item, point);
    if (!previewItem) return;
    this.#consume(event);
    this.#previewActions.openContextMenu(previewItem.item, event);
  };

  /** Open Cube editing instead of Comfy's generic SubgraphNode double-click path. */
  readonly #handleDoubleClick = (event: MouseEvent): void => {
    const point = this.#graphPoint(event);
    if (!point) return;
    const item = this.#itemAt(point);
    if (!item || !containsCubeCanvasPoint(item.layout.header, point)) return;
    this.#consume(event);
    this.#onEdit(item.node);
  };

  /** Begin a native widget session in the real internal node's coordinates. */
  #beginWidget(
    card: CubeCanvasLayout['cards'][number],
    event: PointerEvent,
    point: Vec2,
  ): LiteGraphWidgetPointerSession | null {
    const [x, y] = childGraphPoint(card, point);
    return this.#widgetInteraction.begin(card.node, event, x, y, {
      width: card.rect.width,
      height: card.rect.height,
    });
  }

  /** Complete native widget or history lifecycle once. */
  #finish(event: PointerEvent, cancelled: boolean): void {
    const session = this.#session;
    if (!session || session.pointerId !== event.pointerId) return;
    const point = this.#graphPoint(event);
    this.#consume(event);
    if (session.kind === 'widget' && point) {
      const [x, y] = childGraphPoint(session.card, point);
      session.session.finish(event, x, y, cancelled);
    } else if (session.kind === 'resize' || session.kind === 'preview-resize') {
      this.#history.afterChange?.();
    }
    comfyDrawingElement(this.#canvas).releasePointerCapture?.(event.pointerId);
    this.#session = null;
    this.#markDirty();
    this.#syncCursor(point);
  }

  /** Find the topmost Cube whose real node contains one graph point. */
  #itemAt(point: Vec2): LiteGraphCubeNodeInteractionItem | null {
    return (
      [...this.#getItems()]
        .reverse()
        .find((candidate) => containsCubeCanvasPoint(candidate.layout.frame, point)) ?? null
    );
  }

  /** Convert viewport coordinates through Comfy's active graph transform. */
  #graphPoint(event: MouseEvent): Vec2 | null {
    const bounds = comfyDrawingElement(this.#canvas).getBoundingClientRect();
    const canvasPoint: Vec2 = [event.clientX - bounds.left, event.clientY - bounds.top];
    const converted = optionalComfyCanvasOffset(this.#canvas, canvasPoint);
    if (converted !== undefined) return converted;
    const scale = comfyCanvasZoom(comfyCanvasTransform(this.#canvas));
    const offset = comfyCanvasTransform(this.#canvas)?.offset;
    const point: Vec2 = [
      canvasPoint[0] / scale - Number(offset?.[0] ?? 0),
      canvasPoint[1] / scale - Number(offset?.[1] ?? 0),
    ];
    return point.every(Number.isFinite) ? point : null;
  }

  /** Show native cursors for Cube-owned controls without replacing unrelated host cursors. */
  #syncCursor(point: Vec2 | null): void {
    const item = point ? this.#itemAt(point) : null;
    if (point && item?.layout.previewDivider) {
      if (containsCubeCanvasPoint(item.layout.previewDivider, point)) {
        comfyDrawingElement(this.#canvas).style.cursor = 'col-resize';
        this.#appliedCursor = 'col-resize';
        return;
      }
      const previewItem = findPreviewItem(item, point);
      if (
        previewItem &&
        (containsCubeCanvasPoint(previewItem.downloadAction, point) ||
          (previewItem.revealAction && containsCubeCanvasPoint(previewItem.revealAction, point)))
      ) {
        comfyDrawingElement(this.#canvas).style.cursor = 'pointer';
        this.#appliedCursor = 'pointer';
        return;
      }
    }
    const handle = point ? findResizeHandle(item?.layout ?? null, point) : null;
    if (handle) {
      const cursor = resizeCursor(handle.edge);
      comfyDrawingElement(this.#canvas).style.cursor = cursor;
      this.#appliedCursor = cursor;
      return;
    }
    if (
      point &&
      item &&
      (containsCubeCanvasPoint(item.layout.editAction, point) ||
        this.#titlebarActionAt(item, point) !== null)
    ) {
      comfyDrawingElement(this.#canvas).style.cursor = 'pointer';
      this.#appliedCursor = 'pointer';
      return;
    }
    if (this.#appliedCursor === null) return;
    if (comfyDrawingElement(this.#canvas).style.cursor === this.#appliedCursor) {
      comfyDrawingElement(this.#canvas).style.cursor = '';
    }
    this.#appliedCursor = null;
  }

  /** Return the available Cube titlebar action containing one graph point. */
  #titlebarActionAt(
    item: LiteGraphCubeNodeInteractionItem,
    point: Vec2,
  ): CubeFaceTitlebarActionKey | null {
    for (const action of resolveCubeFaceTitlebarActions(
      requireCubeIdentity(item.node),
      this.#chromeActions,
    )) {
      const target = item.layout.chromeActions[action.key];
      if (target && containsCubeCanvasPoint(target, point)) return action.key;
    }
    return null;
  }

  /** Record one Cube-owned face interaction through the host history boundary. */
  #markDirty(): void {
    this.#history.setDirtyCanvas?.(true, true);
    redrawComfyCanvas(this.#canvas);
  }

  /** Prevent LiteGraph from also applying one Cube-owned interaction. */
  #consume(event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }
}

/** Return the specific preview item currently owning one graph-space point. */
function findPreviewItem(
  item: LiteGraphCubeNodeInteractionItem,
  point: Vec2,
): CubeCanvasPreviewItemLayout | null {
  for (const section of layoutCubeCanvasPreviewSections(
    item.layout.preview,
    item.preview ?? null,
  )) {
    const previewItem = section.items.find((candidate) =>
      containsCubeCanvasPoint(candidate.rect, point),
    );
    if (previewItem) return previewItem;
  }
  return null;
}

/** Resolve real child-node coordinates for one masonry card point. */
function childGraphPoint(card: CubeCanvasLayout['cards'][number], point: Vec2): Vec2 {
  const titleHeight = Math.max(1, card.rect.height - card.bodyHeight);
  return [
    Number(comfyNodePosition(card.node)?.[0]) + point[0] - card.rect.x,
    Number(comfyNodePosition(card.node)?.[1]) + point[1] - card.rect.y - titleHeight,
  ];
}

/** Return the most specific resize handle containing one graph point. */
function findResizeHandle(
  layout: CubeCanvasLayout | null,
  point: Vec2,
): CubeCanvasResizeHandle | null {
  if (!layout) return null;
  if (isBoundaryPortHit(layout, point)) return null;
  const corners = new Set<CubeResizeEdge>(['ne', 'se', 'sw', 'nw']);
  return (
    layout.resizeHandles.find(
      (handle) => corners.has(handle.edge) && containsCubeCanvasPoint(handle.rect, point),
    ) ??
    layout.resizeHandles.find((handle) => containsCubeCanvasPoint(handle.rect, point)) ??
    null
  );
}

/** Reserve native graph-link hit testing around every Cube boundary slot. */
function isBoundaryPortHit(layout: CubeCanvasLayout, point: Vec2): boolean {
  return [...layout.inputs, ...layout.outputs].some((port) => isPortHit(port, point));
}

/** Match Comfy's native slot affordance before considering Cube frame resizing. */
function isPortHit(port: CubeCanvasPort, point: Vec2): boolean {
  return (
    Math.abs(point[0] - port.x) <= BOUNDARY_PORT_HIT_RADIUS &&
    Math.abs(point[1] - port.y) <= BOUNDARY_PORT_HIT_RADIUS
  );
}

/** Map one resize direction to its platform cursor. */
function resizeCursor(edge: CubeResizeEdge): string {
  if (edge === 'n' || edge === 's') return 'ns-resize';
  if (edge === 'e' || edge === 'w') return 'ew-resize';
  if (edge === 'ne' || edge === 'sw') return 'nesw-resize';
  return 'nwse-resize';
}
