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
/** Attribute socket link reads and writes without claiming graph registries and product-owned links. */
import ts from 'typescript';

const socketTypes = new Set([
  'ComfyInput',
  'ComfyOutput',
  'NativeSocketLinks',
  'NativeInputWidgetBinding',
]);

/** Recognize a declared native port or a structurally typed input/output record, through its aliases. */
export function nativeSocketReceiver(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  key: string,
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(receiver)) return false;
  seen.add(receiver);
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const parts = type.isUnionOrIntersection() ? type.types : [type];
  if (
    parts.some(
      (part) =>
        socketTypes.has(part.getSymbol()?.name ?? '') ||
        part
          .getProperty(key)
          ?.declarations?.some(
            (d) => ts.isInterfaceDeclaration(d.parent) && socketTypes.has(d.parent.name.text),
          ),
    )
  )
    return true;
  if (
    ts.isObjectBindingPattern(receiver) &&
    ts.isVariableDeclaration(receiver.parent) &&
    receiver.parent.initializer
  )
    return nativeSocketReceiver(checker, receiver.parent.initializer, key, seen);
  if (
    ts.isParenthesizedExpression(receiver) ||
    ts.isAsExpression(receiver) ||
    ts.isNonNullExpression(receiver)
  )
    return nativeSocketReceiver(checker, receiver.expression, key, seen);
  if (
    !parts.some(
      (part) =>
        !part.getProperty(key) &&
        (part.getStringIndexType() || part.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)),
    )
  )
    return false;
  if (ts.isElementAccessExpression(receiver))
    return /(?:^|\.)(?:inputs|outputs)$/.test(receiver.expression.getText());
  if (!ts.isIdentifier(receiver)) return false;
  if (/^(?:input|output|socket|slot|nativeInput|nativeOutput)$/.test(receiver.text)) return true;
  const decl = checker.getSymbolAtLocation(receiver)?.valueDeclaration;
  return (
    !!decl &&
    ts.isVariableDeclaration(decl) &&
    !!decl.initializer &&
    nativeSocketReceiver(checker, decl.initializer, key, seen)
  );
}
