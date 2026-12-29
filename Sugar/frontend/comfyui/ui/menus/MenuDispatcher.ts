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
 * Route each gesture through a single capture boundary before a native card or editor isolates it.
 * A feature claims the request by cancelling it. A declined request continues to its parent.
 */
type Route = (event: MouseEvent, origin: HTMLElement, keyboard?: KeyboardEvent) => void;
type Scope = 'card' | 'field';
const dispatchers = new WeakMap<Document, MenuDispatcher>();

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
export function withholdBrowserMenu(event: Event): void {
  if (event.defaultPrevented || !(event.target instanceof Element)) return;
  if (event.target.closest(ownedMenuSurfaces)) event.preventDefault();
}

/**
 * End a right-click at an embedded control. The control answers first, `rest` takes what it leaves,
 * and the card around it is never asked.
 */
export function containMenuGesture(
  control: HTMLElement,
  rest: (event: MouseEvent) => void = withholdBrowserMenu,
): () => void {
  const { contained } = dispatcher(control.ownerDocument);
  const end = (event: MouseEvent): void => {
    if (!event.defaultPrevented) rest(event);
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
  constructor(private readonly origin: HTMLElement) {
    const box = origin.getBoundingClientRect();
    super('contextmenu', { cancelable: true, clientX: box.left, clientY: box.bottom });
  }
  override get target(): HTMLElement {
    return this.origin;
  }
}

/** Surface keys follow the DOM lifetime. Document-wide owners explicitly release their leases. */
class MenuDispatcher {
  readonly surfaces = new WeakMap<HTMLElement, Route>();
  readonly contained = new WeakSet<HTMLElement>();
  readonly routes = {
    card: new Set<Route>(),
    field: new Set<Route>(),
  };
  constructor(document: Document) {
    document.documentElement.addEventListener('contextmenu', this.#pointer, true);
    document.documentElement.addEventListener('keydown', this.#key, true);
  }
  readonly #pointer = (event: MouseEvent): void => this.#route(event);
  readonly #key = (event: KeyboardEvent): void => {
    if (
      event.isComposing ||
      event.repeat ||
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      !(event.target instanceof HTMLElement)
    )
      return;
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey))
      this.#route(new KeyboardRequest(event.target), event);
  };
  #route(event: MouseEvent, keyboard?: KeyboardEvent): void {
    if (event.defaultPrevented) return;
    const path = (keyboard ?? event)
      .composedPath()
      .filter((node): node is HTMLElement => node instanceof HTMLElement);
    const origin = path[0];
    if (!origin) return;
    const offer = (route: Route, element = origin, request = event): boolean => {
      route(request, element, keyboard);
      if (!request.defaultPrevented) return false;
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
        if (route && offer(route, option, new KeyboardRequest(option))) return;
      }
    }
    for (const route of this.routes.card) if (offer(route)) return;
    for (const route of this.routes.field) if (offer(route)) return;
    for (const element of path) {
      const route = this.surfaces.get(element);
      if ((route && offer(route, element)) || this.contained.has(element)) return;
    }
  }
}

/** Keep the dispatcher local to the browser document, including embedded hosts. */
function dispatcher(document: Document): MenuDispatcher {
  let current = dispatchers.get(document);
  if (!current) {
    current = new MenuDispatcher(document);
    dispatchers.set(document, current);
  }
  return current;
}

/** Register a dynamic card or text field resolver. */
export function routeMenus(document: Document, scope: Scope, route: Route): () => void {
  const routes = dispatcher(document).routes[scope];
  routes.add(route);
  return () => {
    routes.delete(route);
  };
}

/** Register an exact surface. Nested controls get the first opportunity to handle their gesture. */
export function menuSurface(element: HTMLElement, route: Route): () => void {
  const surfaces = dispatcher(element.ownerDocument).surfaces;
  surfaces.set(element, route);
  return () => {
    if (surfaces.get(element) === route) surfaces.delete(element);
  };
}

/** Bind recycled Vue rows to their current actions, including the latest model identity. */
export function menuBinding(route: Route) {
  const bind = (node: { readonly el?: unknown }): void => {
    if (node.el instanceof HTMLElement) menuSurface(node.el, route);
  };
  return { onVnodeMounted: bind, onVnodeUpdated: bind };
}
