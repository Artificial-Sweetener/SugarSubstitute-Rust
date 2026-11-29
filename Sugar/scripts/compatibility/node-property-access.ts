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
/** Recognize edits of native node property storage and its change callbacks. */
import ts from 'typescript';
import { receiverNames } from './native-members.js';

function modifiesRecord(access: ts.Node, receiver: ts.Node): boolean {
  const member =
    ts.isElementAccessExpression(access.parent) && access.parent.argumentExpression === access
      ? access.parent
      : access;
  const parent = member.parent;
  if (ts.isBinaryExpression(parent) && parent.left === member)
    return (
      parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
    );
  if (ts.isDeleteExpression(parent)) return true;
  if (
    !ts.isCallExpression(parent) ||
    parent.arguments[1] !== member ||
    parent.arguments[0] !== receiver
  )
    return false;
  // The scanner passes literal call keys only after resolving the built-in Object or Reflect method.
  const method = parent.expression;
  return (
    ts.isPropertyAccessExpression(method) &&
    ['set', 'defineProperty', 'deleteProperty'].includes(method.name.text)
  );
}

/** Match node receivers, including a derived LiteGraph type that redeclares its properties. */
export function nodePropertyOperation(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  key: string,
  access: ts.Node,
): string | null {
  const replaces = key === 'properties' && modifiesRecord(access, receiver);
  if (!replaces && key !== 'setProperty' && key !== 'onPropertyChanged') return null;
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  for (const item of type.isUnionOrIntersection() ? type.types : [type]) {
    if (receiverNames(item).has('ComfyNode'))
      return replaces ? 'host node property write' : 'host node property method';
  }
  return null;
}
