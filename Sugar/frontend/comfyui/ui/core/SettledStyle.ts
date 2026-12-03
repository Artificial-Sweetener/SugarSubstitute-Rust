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
/** Read an element's style as it will be once the transitions it is running have ended. */

/**
 * Return the computed style of `element` with its transitions on `properties` ended.
 *
 * A style that was just written can start a transition, and until it ends an engine may report
 * the value the element is leaving. Comfy gives every element a near-instant transition under
 * reduced motion, so an owner that writes a style and reads it back in the same task ends those
 * transitions first. Transitions on other properties keep running.
 */
export function settledStyle(
  element: Element,
  properties: readonly string[],
): CSSStyleDeclaration | null {
  const view = element.ownerDocument.defaultView;
  if (!view) return null;
  const style = view.getComputedStyle(element);
  // Reading a property makes the engine start the transition a pending write asks for.
  for (const property of properties) style.getPropertyValue(property);
  if (typeof element.getAnimations === 'function')
    for (const animation of element.getAnimations()) {
      const property: unknown = Reflect.get(animation, 'transitionProperty');
      if (typeof property === 'string' && properties.includes(property)) animation.finish();
    }
  return view.getComputedStyle(element);
}
