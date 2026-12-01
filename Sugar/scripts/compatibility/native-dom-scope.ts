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
/** Identify the native DOM node on which a scoped lookup actually runs. */
import ts from 'typescript';
import { exactNativeLandmark } from './frontend-host-signatures.js';

/** Follow immutable aliases and individual elements of native querySelectorAll results. */
export function nativeDomScope(program: ts.Program, receiver: ts.Expression) {
  const checker = program.getTypeChecker();
  const seen = new Set<ts.Symbol>();
  let expression = receiver;
  let collection = false;
  while (true) {
    if (ts.isParenthesizedExpression(expression) || ts.isNonNullExpression(expression)) {
      expression = expression.expression;
      continue;
    }
    if (!ts.isIdentifier(expression)) break;
    const symbol = checker.getSymbolAtLocation(expression);
    const declaration = symbol?.valueDeclaration;
    if (
      !symbol ||
      seen.has(symbol) ||
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !ts.isVariableDeclarationList(declaration.parent) ||
      !(declaration.parent.flags & ts.NodeFlags.Const)
    )
      return;
    seen.add(symbol);
    const loop = declaration.parent.parent;
    if (ts.isForOfStatement(loop)) {
      if (collection || !ts.isIdentifier(declaration.name)) return;
      expression = loop.expression;
      collection = true;
    } else if (declaration.initializer && ts.isIdentifier(declaration.name)) {
      expression = declaration.initializer;
    } else return;
  }
  if (!ts.isCallExpression(expression) || !ts.isPropertyAccessExpression(expression.expression))
    return;
  const method = expression.expression.name.text;
  if (
    collection ? method !== 'querySelectorAll' : method !== 'querySelector' && method !== 'closest'
  )
    return;
  const signature = checker.getResolvedSignature(expression)?.declaration;
  if (!signature || !program.isSourceFileDefaultLibrary(signature.getSourceFile())) return;
  const argument = expression.arguments[0];
  if (!argument) return;
  const type = checker.getTypeAtLocation(argument);
  if (type.isStringLiteral() && exactNativeLandmark(type.value))
    return { selector: type.value, lookup: expression };
}
