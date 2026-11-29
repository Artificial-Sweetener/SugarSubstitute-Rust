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
/** Identify browser-owned canvas operations while retaining observations on Comfy's graph canvas. */
import ts from 'typescript';

/** Verify the browser declared the member and SugarCubes allocated the receiving canvas. */
export function isLocalBrowserCanvasMember(
  program: ts.Program,
  checker: ts.TypeChecker,
  receiver: ts.Expression,
  key: string,
): boolean {
  const property = checker.getTypeAtLocation(receiver).getNonNullableType().getProperty(key);
  if (
    !property?.declarations?.every((declaration) =>
      program.isSourceFileDefaultLibrary(declaration.getSourceFile()),
    )
  )
    return false;
  const seen = new Set<ts.Symbol>();
  let origin = receiver;
  while (ts.isIdentifier(origin)) {
    const symbol = checker.getSymbolAtLocation(origin);
    const declaration = symbol?.valueDeclaration;
    if (
      !symbol ||
      seen.has(symbol) ||
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !ts.isVariableDeclarationList(declaration.parent) ||
      !(declaration.parent.flags & ts.NodeFlags.Const) ||
      !declaration.initializer
    )
      return false;
    seen.add(symbol);
    origin = declaration.initializer;
  }
  if (!ts.isCallExpression(origin) && !ts.isNewExpression(origin)) return false;
  const signature = checker.getResolvedSignature(origin)?.declaration;
  if (!signature || !program.isSourceFileDefaultLibrary(signature.getSourceFile())) return false;
  if (ts.isNewExpression(origin))
    return ts.isIdentifier(origin.expression) && origin.expression.text === 'OffscreenCanvas';
  const tag = origin.arguments[0];
  return (
    ts.isPropertyAccessExpression(origin.expression) &&
    origin.expression.name.text === 'createElement' &&
    tag !== undefined &&
    ts.isStringLiteralLike(tag) &&
    tag.text === 'canvas'
  );
}
