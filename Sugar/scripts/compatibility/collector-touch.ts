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
/** Describe one compiler observation: its record, its stated intent and the declarations around it. */
import ts from 'typescript';

/** The record `tools.compatibility.observation.Touch` reads back, field for field. */
export interface Touch {
  path: string;
  line: number;
  column: number;
  end_line?: number;
  end_column?: number;
  kind: string;
  assumption: string;
  intent: string;
  declaration_owner?: string;
  native_dependency?: string | undefined;
  plain_read?: string;
  public_call?: string;
  typed_member?: string;
  member_declaration?: string;
  editor_schema_field?: string | undefined;
  scoped_dependency?: string | undefined;
  scope_source?: string;
  enclosing: string;
}

/** Explain a site with the nearest doc comment around it, or the module's own. */
export function sourceIntent(item: ts.Node): string {
  for (let scope: ts.Node | undefined = item; scope; scope = scope.parent) {
    for (const doc of ts.getJSDocCommentsAndTags(scope)) {
      if (ts.isJSDoc(doc) && typeof doc.comment === 'string' && doc.comment.trim())
        return doc.comment.trim();
    }
  }
  const moduleDoc = item.getSourceFile().text.match(/\/\*\*([\s\S]*?)\*\//);
  return moduleDoc?.[1]?.replace(/^\s*\* ?/gm, '').trim() ?? '';
}

/** Name the declaration a node belongs to, leaving anonymous functions to the name they are bound to. */
function declarationName(node: ts.Node): string | undefined {
  if (ts.isConstructorDeclaration(node)) return 'constructor';
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isClassLike(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isAccessor(node) ||
    ts.isPropertyDeclaration(node) ||
    ts.isVariableDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isModuleDeclaration(node) ||
    ts.isInterfaceDeclaration(node) ||
    ts.isTypeAliasDeclaration(node) ||
    ts.isEnumDeclaration(node)
  )
    return node.name?.getText();
  return undefined;
}

/** Give a site the declaration chain that survives line moves and changes when code moves elsewhere. */
export function enclosingDeclarations(node: ts.Node): string {
  const names: string[] = [];
  for (let scope = node.parent; scope; scope = scope.parent) {
    const name = declarationName(scope);
    if (name) names.unshift(name);
  }
  return names.join('.');
}
