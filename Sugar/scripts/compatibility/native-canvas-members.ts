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
/** Trace private selection, clipboard and menu operations to the installed graph canvas. */
import ts from 'typescript';
import { fromComfyField } from './native-members.js';

const ownerByKey = new Map([
  ['canvas', 'frontend/comfyui/ui/graph/ComfyDrawingSurface.ts'],
  ['_deserializeItems', 'frontend/comfyui/ui/cube/placement/ComfyCubeHostMutationGuard.ts'],
  ['selectedItems', 'frontend/comfyui/ui/graph/ComfyCanvasSelection.ts'],
  ['getNodeMenuOptions', 'frontend/comfyui/ui/affordance/ComfyCubeNativeMenuAdapter.ts'],
  ['getCanvasMenuOptions', 'frontend/comfyui/ui/affordance/ComfyCubeNativeMenuAdapter.ts'],
]);

/** Recognize receiver aliases, including mapped types retaining their original field declaration. */
export function nativeCanvasInteraction(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  key: string,
): string | null {
  const owner = ownerByKey.get(key);
  if (!owner) return null;
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const declared = type.getProperty(key)?.declarations?.some((declaration) =>
    declaration
      .getSourceFile()
      .fileName.replaceAll('\\', '/')
      .endsWith('/' + owner),
  );
  if (!declared && !fromComfyField(checker, receiver, 'canvas')) return null;
  if (key === 'canvas') return 'host graph drawing element';
  if (key === '_deserializeItems') return 'host clipboard deserializer';
  return key === 'selectedItems' ? 'host canvas selection' : 'host canvas final menu';
}
