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
/** Capture native link strokes once and suspend only their paint during presentation travel. */
import { restoreNativePresentation } from '../NativePresentationRestoration.js';
import { comfyDrawingElement } from '../../graph/ComfyDrawingSurface.js';
import { isRecord } from '../../types/common.js';
import { NativeLinkPathRecording, } from './NativeLinkPathRecording.js';
/** Resolve an optional native renderer method at the dynamic Comfy boundary. */
function method(owner, name) {
    const value = owner[name];
    return typeof value === 'function'
        ? (...arguments_) => Reflect.apply(value, owner, arguments_)
        : null;
}
/** The route styles whose path Comfy builds from a link's endpoints. */
const ROUTE_MODES = new Set(['spline', 'straight', 'linear']);
/** Capture existing visible routes, preserving canonical paths and all unrelated canvas painting. */
export function captureMasonryLinkPaths(canvas, container) {
    if (!canvas)
        return null;
    const links = canvas.linkRenderer;
    const renderer = isRecord(links) ? links.pathRenderer : null;
    if (!isRecord(renderer))
        return null;
    const draw = method(canvas, 'draw');
    const drawPath = method(renderer, 'drawLinkPath');
    const drawLink = method(renderer, 'drawLink');
    if (!draw || !drawPath)
        return null;
    const original = Object.getOwnPropertyDescriptor(renderer, 'drawLinkPath');
    const originalLink = Object.getOwnPropertyDescriptor(renderer, 'drawLink');
    const available = (property) => property ? property.configurable : Object.isExtensible(renderer);
    if (!available(original) || (drawLink && !available(originalLink)))
        return null;
    const strokes = [];
    const bounds = container.getBoundingClientRect();
    const hostBounds = comfyDrawingElement(canvas)?.getBoundingClientRect();
    let collecting = true;
    let overflow = false;
    let restored = false;
    const replacement = (...arguments_) => {
        if (restored)
            return drawPath(...arguments_);
        const [context, , link, options, width, color] = arguments_;
        if (!(context instanceof CanvasRenderingContext2D) ||
            !isRecord(link) ||
            !isRecord(options) ||
            !isRecord(options.style) ||
            typeof width !== 'number' ||
            typeof color !== 'string' ||
            typeof link.id !== 'string' ||
            link.id === 'temp')
            return drawPath(...arguments_);
        if (typeof options.style.mode !== 'string' || !ROUTE_MODES.has(options.style.mode))
            return drawPath(...arguments_);
        const ownStroke = Object.getOwnPropertyDescriptor(context, 'stroke');
        const suppress = () => undefined;
        Object.defineProperty(context, 'stroke', { configurable: true, value: suppress });
        try {
            return record(context, link, options, width, color, arguments_);
        }
        finally {
            if (context.stroke === suppress) {
                if (ownStroke)
                    Object.defineProperty(context, 'stroke', ownStroke);
                else
                    Reflect.deleteProperty(context, 'stroke');
            }
        }
    };
    /** Have the host build one route into a recording, then into its own path, without painting. */
    const record = (context, link, options, width, color, arguments_) => {
        if (collecting) {
            if (strokes.length >= 512)
                overflow = true;
            else {
                const recording = new NativeLinkPathRecording();
                // The host builds the route with whichever path builder it has for the mode.
                drawPath(context, recording, link, options, width, color);
                const transform = context.getTransform();
                // The context already carries the buffer's device scale, so the buffer's own size gives
                // the whole mapping to CSS pixels.
                const paintScaleX = hostBounds ? hostBounds.width / context.canvas.width : 1;
                const paintScaleY = hostBounds ? hostBounds.height / context.canvas.height : 1;
                strokes.push({
                    link: String(link.id),
                    path: recording.path,
                    color,
                    width,
                    transform: `matrix(${transform.a * paintScaleX} ${transform.b * paintScaleY} ${transform.c * paintScaleX} ${transform.d * paintScaleY} ${transform.e * paintScaleX + (hostBounds?.x ?? bounds.x) - bounds.x} ${transform.f * paintScaleY + (hostBounds?.y ?? bounds.y) - bounds.y})`,
                    opacity: context.globalAlpha,
                    lineCap: context.lineCap,
                });
            }
        }
        return drawPath(...arguments_);
    };
    /** Keep markers and execution-flow decoration from remaining after their stroke retracts. */
    const linkReplacement = (...arguments_) => {
        if (!drawLink)
            return undefined;
        const [context, link, options] = arguments_;
        if (restored || !isRecord(options) || !isRecord(options.style))
            return drawLink(...arguments_);
        return drawLink(context, link, {
            ...options,
            animation: undefined,
            style: { ...options.style, showArrows: false, showCenterMarker: false },
        });
    };
    const undo = [];
    const release = (failures) => {
        if (restored)
            return;
        restored = true;
        restoreNativePresentation(undo, failures);
    };
    const restore = () => release([]);
    const install = (name, hook, previous) => {
        undo.push(() => {
            if (Object.getOwnPropertyDescriptor(renderer, name)?.value !== hook)
                return;
            if (previous)
                Object.defineProperty(renderer, name, previous);
            else if (!Reflect.deleteProperty(renderer, name))
                throw new TypeError('Could not release ' + name);
        });
        Object.defineProperty(renderer, name, { configurable: true, writable: true, value: hook });
    };
    try {
        install('drawLinkPath', replacement, original);
        if (drawLink)
            install('drawLink', linkReplacement, originalLink);
        undo.unshift(() => method(canvas, 'draw')?.(false, true));
        draw(false, true);
        collecting = false;
    }
    catch (error) {
        release([error]);
        throw error;
    }
    if (!strokes.length || overflow) {
        restore();
        return null;
    }
    return { strokes, restore };
}
