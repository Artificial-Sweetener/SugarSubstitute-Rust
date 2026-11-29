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
/** Record the runtime exports SugarCubes imports or re-exports from the installed frontend. */
import ts from 'typescript';

/** Use the upstream export name even when a consumer aliases it locally. */
export function hostModuleBindings(node: ts.Node): string[] {
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const url = node.arguments[0];
    return url && ts.isStringLiteralLike(url) && url.text.startsWith('/scripts/')
      ? [url.text + '#*']
      : [];
  }
  if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return [];
  const path = node.moduleSpecifier;
  if (!path || !ts.isStringLiteralLike(path) || !path.text.startsWith('/scripts/')) return [];
  const names: string[] = [];
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    if (!clause || clause.isTypeOnly) return [];
    if (clause.name) names.push('default');
    const bindings = clause.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements)
        if (!item.isTypeOnly) names.push((item.propertyName ?? item.name).text);
    } else if (bindings) names.push('*');
  } else {
    if (node.isTypeOnly) return [];
    if (node.exportClause && ts.isNamedExports(node.exportClause)) {
      for (const item of node.exportClause.elements)
        if (!item.isTypeOnly) names.push((item.propertyName ?? item.name).text);
    } else names.push('*');
  }
  return names.map((name) => path.text + '#' + name);
}

/** Classify the module string on its own syntax node, even for multiline or mixed imports. */
export function staticHostModule(
  node: ts.StringLiteralLike | ts.TemplateLiteralToken,
): { typeOnly: boolean; bindings: string[] } | undefined {
  if (!node.text.startsWith('/scripts/')) return;
  const declaration = node.parent;
  if (
    (!ts.isImportDeclaration(declaration) && !ts.isExportDeclaration(declaration)) ||
    declaration.moduleSpecifier !== node
  )
    return;
  const typeOnly = ts.isImportDeclaration(declaration)
    ? declaration.importClause?.isTypeOnly === true
    : declaration.isTypeOnly;
  return { typeOnly, bindings: [...new Set(hostModuleBindings(declaration))] };
}
