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
/** Keep keyboard focus in the settings frame while the dialog's own content is hidden under it. */

/**
 * Return focus to the frame when the dialog gives it to content the frame hides.
 *
 * Comfy focuses its own settings search a moment after the dialog mounts. That field is hidden
 * while the frame presents the dialog, and a browser that then drops focus from a hidden field
 * leaves it on nothing the user can see.
 *
 * @param root The dialog element that holds both Comfy's content and the frame.
 * @param frame The frame's element.
 * @param coversDialog Whether the frame is presenting the dialog in place of Comfy's content.
 * @param focusFrame Focuses the frame's first field.
 * @returns The release of the listener.
 */
export function keepFocusInSettingsFrame(
  root: HTMLElement,
  frame: HTMLElement,
  coversDialog: () => boolean,
  focusFrame: () => void,
): () => void {
  const returned = (event: FocusEvent): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || frame.contains(target) || !coversDialog()) return;
    const previous = event.relatedTarget;
    if (previous instanceof HTMLElement && frame.contains(previous)) previous.focus();
    else focusFrame();
  };
  root.addEventListener('focusin', returned);
  return () => root.removeEventListener('focusin', returned);
}
