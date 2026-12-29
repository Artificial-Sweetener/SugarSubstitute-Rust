const dispatchers = new WeakMap();
/** Theme scopes include the whole Comfy graph and confer no input ownership. */
export const ownedMenuSurfaces = [
    '[data-sc-floating-surface]',
    '.sugarcubes-modal-overlay',
    '.sc-substitute-frame',
    '.sugarcubes-workflow-masonry',
    '.sc-cube-stack-host',
    '.sugarcubes-settings-row',
    '[id^="SugarCubes."]',
    '.sc-cube-prompt-editor',
    '.sugarcubes-cube-face',
    '.sc-overrides-toolbar',
    '.sc-generation-strip',
    '.sc-generation-queue',
    '.sc-text-assets',
    '.sc-model-wall',
    '.sc-model-popup',
].join(',');
/**
 * Keep the browser's own menu off a SugarCubes surface. This claims nothing, so it belongs after
 * every owner: ComfyUI and custom nodes answer a right-click on its way up from their node.
 */
export function withholdBrowserMenu(event) {
    if (event.defaultPrevented || !(event.target instanceof Element))
        return;
    if (event.target.closest(ownedMenuSurfaces))
        event.preventDefault();
}
/**
 * End a right-click at an embedded control. The control answers first, `rest` takes what it leaves,
 * and the card around it is never asked.
 */
export function containMenuGesture(control, rest = withholdBrowserMenu) {
    const { contained } = dispatcher(control.ownerDocument);
    const end = (event) => {
        if (!event.defaultPrevented)
            rest(event);
        event.stopPropagation();
    };
    contained.add(control);
    control.addEventListener('contextmenu', end);
    return () => {
        contained.delete(control);
        control.removeEventListener('contextmenu', end);
    };
}
/** Carry the keyboard anchor directly to matching handlers without synthesizing a second DOM gesture. */
class KeyboardRequest extends MouseEvent {
    origin;
    constructor(origin) {
        const box = origin.getBoundingClientRect();
        super('contextmenu', { cancelable: true, clientX: box.left, clientY: box.bottom });
        this.origin = origin;
    }
    get target() {
        return this.origin;
    }
}
/** Surface keys follow the DOM lifetime. Document-wide owners explicitly release their leases. */
class MenuDispatcher {
    surfaces = new WeakMap();
    contained = new WeakSet();
    routes = {
        card: new Set(),
        field: new Set(),
    };
    constructor(document) {
        document.documentElement.addEventListener('contextmenu', this.#pointer, true);
        document.documentElement.addEventListener('keydown', this.#key, true);
    }
    #pointer = (event) => this.#route(event);
    #key = (event) => {
        if (event.isComposing ||
            event.repeat ||
            event.defaultPrevented ||
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            !(event.target instanceof HTMLElement))
            return;
        if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))
            this.#route(new KeyboardRequest(event.target), event);
    };
    #route(event, keyboard) {
        if (event.defaultPrevented)
            return;
        const path = (keyboard ?? event)
            .composedPath()
            .filter((node) => node instanceof HTMLElement);
        const origin = path[0];
        if (!origin)
            return;
        const offer = (route, element = origin, request = event) => {
            route(request, element, keyboard);
            if (!request.defaultPrevented)
                return false;
            (keyboard ?? event).preventDefault();
            (keyboard ?? event).stopImmediatePropagation();
            return true;
        };
        // A combobox or prompt retains focus while its arrow keys move the active option.
        if (keyboard) {
            const active = origin.getAttribute('aria-activedescendant');
            const controls = origin.getAttribute('aria-controls');
            const option = active && origin.ownerDocument.getElementById(active);
            if (option && controls && origin.ownerDocument.getElementById(controls)?.contains(option)) {
                const route = this.surfaces.get(option);
                if (route && offer(route, option, new KeyboardRequest(option)))
                    return;
            }
        }
        for (const route of this.routes.card)
            if (offer(route))
                return;
        for (const route of this.routes.field)
            if (offer(route))
                return;
        for (const element of path) {
            const route = this.surfaces.get(element);
            if ((route && offer(route, element)) || this.contained.has(element))
                return;
        }
    }
}
/** Keep the dispatcher local to the browser document, including embedded hosts. */
function dispatcher(document) {
    let current = dispatchers.get(document);
    if (!current) {
        current = new MenuDispatcher(document);
        dispatchers.set(document, current);
    }
    return current;
}
/** Register a dynamic card or text field resolver. */
export function routeMenus(document, scope, route) {
    const routes = dispatcher(document).routes[scope];
    routes.add(route);
    return () => {
        routes.delete(route);
    };
}
/** Register an exact surface. Nested controls get the first opportunity to handle their gesture. */
export function menuSurface(element, route) {
    const surfaces = dispatcher(element.ownerDocument).surfaces;
    surfaces.set(element, route);
    return () => {
        if (surfaces.get(element) === route)
            surfaces.delete(element);
    };
}
/** Bind recycled Vue rows to their current actions, including the latest model identity. */
export function menuBinding(route) {
    const bind = (node) => {
        if (node.el instanceof HTMLElement)
            menuSurface(node.el, route);
    };
    return { onVnodeMounted: bind, onVnodeUpdated: bind };
}
