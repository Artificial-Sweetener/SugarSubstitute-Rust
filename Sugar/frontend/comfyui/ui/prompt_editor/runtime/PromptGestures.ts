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
/** A prompt answers its own keys, pointer, wheel and right-click. */
import { containMenuGesture } from '../../menus/MenuDispatcher.js';

const TYPING_AND_POINTING = ['keydown', 'keyup', 'pointerdown', 'wheel'] as const;

/** Keep what a person does in a prompt from the card and graph around it. */
export function containPromptGestures(editor: HTMLElement): void {
  for (const type of TYPING_AND_POINTING)
    editor.addEventListener(type, (event) => event.stopPropagation());
  containMenuGesture(editor);
}
