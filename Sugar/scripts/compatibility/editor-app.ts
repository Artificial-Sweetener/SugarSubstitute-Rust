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
/** Trace Photoshop application fields to the module provided by the editor. */
import ts from 'typescript';

/** Resolve only imported application roots and immutable aliases of their literal property chains. */
export function photoshopAppPath(
  checker: ts.TypeChecker,
  access: ts.Expression,
): string | undefined {
  const parts: string[] = [];
  let cursor = access;
  const seen = new Set<ts.Symbol>();
  for (;;) {
    if (ts.isPropertyAccessExpression(cursor) || ts.isElementAccessExpression(cursor)) {
      if (ts.isPropertyAccessExpression(cursor)) parts.unshift(cursor.name.text);
      else if (ts.isStringLiteralLike(cursor.argumentExpression))
        parts.unshift(cursor.argumentExpression.text);
      else return;
      cursor = cursor.expression;
      continue;
    }
    if (!ts.isIdentifier(cursor)) return;
    const symbol = checker.getSymbolAtLocation(cursor);
    const binding = symbol?.declarations?.[0];
    if (!symbol || seen.has(symbol) || !binding) return;
    seen.add(symbol);
    if (
      ts.isVariableDeclaration(binding) &&
      binding.initializer &&
      ts.isVariableDeclarationList(binding.parent) &&
      binding.parent.flags & ts.NodeFlags.Const
    ) {
      cursor = binding.initializer;
      continue;
    }
    const specifier = ts.isImportSpecifier(binding);
    const declaration = specifier
      ? binding.parent.parent.parent
      : ts.isNamespaceImport(binding)
        ? binding.parent.parent
        : null;
    if (
      !declaration ||
      !ts.isImportDeclaration(declaration) ||
      !ts.isStringLiteral(declaration.moduleSpecifier) ||
      declaration.moduleSpecifier.text !== 'photoshop'
    )
      return;
    if (specifier ? (binding.propertyName ?? binding.name).text !== 'app' : parts.shift() !== 'app')
      return;
    return parts.length ? 'photoshop.app.' + parts.join('.') : undefined;
  }
}
