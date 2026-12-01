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
/** Locate the source module markers that esbuild emits between top-level statements. */
import ts from 'typescript';

const moduleComment =
  /^\/\/ ((?:frontend|integrations|node_modules|\.\.?\/)[^\r\n]*\.[a-z\d]+)\s*$/i;

/** Return each real leading marker, including repeated module boundaries before a statement. */
export function moduleMarkers(
  text: string,
  statement: ts.Statement,
): { name: string; offset: number }[] {
  const found: { name: string; offset: number }[] = [];
  ts.forEachLeadingCommentRange(text, statement.pos, (offset, end, kind) => {
    if (kind !== ts.SyntaxKind.SingleLineCommentTrivia) return;
    const name = moduleComment.exec(text.slice(offset, end))?.[1];
    if (name) found.push({ name, offset });
  });
  return found;
}
