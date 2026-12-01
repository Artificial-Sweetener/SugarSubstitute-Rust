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
/** Separate SugarCubes' own Vue application lifecycle from members on Comfy's application. */
import ts from 'typescript';

const vueMembers = new Set([
  'mount',
  'unmount',
  'provide',
  'config',
  'config.errorHandler',
  'config.idPrefix',
]);

/** Match public Vue calls only when the application originates at the imported Vue createApp factory. */
export function isLocalVueAppMember(checker: ts.TypeChecker, access: ts.Expression): boolean {
  const parts: string[] = [];
  let root = access;
  while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) {
    if (ts.isPropertyAccessExpression(root)) parts.unshift(root.name.text);
    else if (ts.isStringLiteralLike(root.argumentExpression))
      parts.unshift(root.argumentExpression.text);
    else return false;
    root = root.expression;
  }
  if (!vueMembers.has(parts.join('.'))) return false;
  const seen = new Set<ts.Symbol>();
  while (ts.isIdentifier(root)) {
    const symbol = checker.getSymbolAtLocation(root);
    const binding = symbol?.valueDeclaration;
    if (
      !symbol ||
      seen.has(symbol) ||
      !binding ||
      !ts.isVariableDeclaration(binding) ||
      !ts.isVariableDeclarationList(binding.parent) ||
      !(binding.parent.flags & ts.NodeFlags.Const) ||
      !binding.initializer
    )
      return false;
    seen.add(symbol);
    root = binding.initializer;
  }
  if (!ts.isCallExpression(root)) return false;
  const fn = root.expression;
  if (ts.isPropertyAccessExpression(fn) && fn.name.text === 'createApp') {
    const binding = checker.getSymbolAtLocation(fn.expression)?.declarations?.[0];
    return !!binding && ts.isNamespaceImport(binding) && fromVue(binding.parent.parent);
  }
  const binding = ts.isIdentifier(fn) && checker.getSymbolAtLocation(fn)?.declarations?.[0];
  return (
    !!binding &&
    ts.isImportSpecifier(binding) &&
    (binding.propertyName ?? binding.name).text === 'createApp' &&
    fromVue(binding.parent.parent.parent)
  );
}

function fromVue(declaration: ts.Node): boolean {
  return (
    ts.isImportDeclaration(declaration) &&
    ts.isStringLiteral(declaration.moduleSpecifier) &&
    declaration.moduleSpecifier.text === 'vue'
  );
}
