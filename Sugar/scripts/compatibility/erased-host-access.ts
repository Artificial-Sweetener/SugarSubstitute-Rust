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
/**
 * Find host access that hides which member it reaches.
 *
 * A member named by a computed key, a host value cast to a type that no longer describes the
 * host, and a listener installed under a computed event name all reach ComfyUI without a
 * dependency name the owner register can claim. Each is reported under the host type it
 * starts from, so an owning adapter can claim it and any other module needs one. A member that a
 * local type inherits from a host type is resolved to the host type that declares it.
 */
import ts from 'typescript';
import { hostTypes } from './frontend-host-signatures.js';

export interface ErasedHostAccess {
  kind: 'computed host member' | 'host type erasure' | 'computed host event';
  assumption: string;
}

const listenerMethods = new Set(['addEventListener', 'removeEventListener']);

/** Name the host type a value has, ignoring null and undefined. */
export function hostTypeName(checker: ts.TypeChecker, node: ts.Node): string | undefined {
  return hostLineage(checker, checker.getNonNullableType(checker.getTypeAtLocation(node)));
}

/**
 * Name the host type a type is or extends. A local interface that extends a host type is the host
 * under another name: a computed key on it can reach any member it inherits.
 */
function hostLineage(
  checker: ts.TypeChecker,
  type: ts.Type,
  seen = new Set<ts.Type>(),
): string | undefined {
  const name = type.aliasSymbol?.name ?? type.getSymbol()?.name ?? '';
  if (hostTypes.test(name)) return name;
  if (seen.has(type) || !(type.flags & ts.TypeFlags.Object)) return undefined;
  seen.add(type);
  const objectFlags = (type as ts.ObjectType).objectFlags;
  if (!(objectFlags & ts.ObjectFlags.ClassOrInterface)) return undefined;
  for (const base of checker.getBaseTypes(type as ts.InterfaceType)) {
    const host = hostLineage(checker, base, seen);
    if (host) return host;
  }
  return undefined;
}

/** A key is static when the compiler knows every value it can take without being told. */
function staticKey(checker: ts.TypeChecker, expression: ts.Expression): boolean {
  let key = expression;
  while (ts.isParenthesizedExpression(key)) key = key.expression;
  if (ts.isStringLiteralLike(key) || ts.isNumericLiteral(key)) return true;
  // An assertion states the key's values rather than proving them.
  if (ts.isAsExpression(key) || ts.isTypeAssertionExpression(key)) return false;
  const type = checker.getTypeAtLocation(key);
  const literal = (part: ts.Type): boolean => part.isStringLiteral() || part.isNumberLiteral();
  return literal(type) || (type.isUnion() && type.types.every(literal));
}

function erasure(
  checker: ts.TypeChecker,
  node: ts.AsExpression | ts.TypeAssertion,
): string | undefined {
  if (ts.isConstTypeReference(node.type)) return undefined;
  const host = hostTypeName(checker, node.expression);
  if (!host) return undefined;
  const source = checker.getNonNullableType(checker.getTypeAtLocation(node.expression));
  const target = checker.getTypeFromTypeNode(node.type);
  // Narrowing to a subtype keeps every host member typed; anything else forgets the host.
  return checker.isTypeAssignableTo(target, source) ? undefined : host;
}

/**
 * Resolve the host type a member access reaches. A local type that extends a host type reaches the
 * host through every member it inherits, so the host type that declares the member answers for it
 * exactly as it would for a receiver typed as the host.
 */
export function reachedHostType(
  checker: ts.TypeChecker,
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  receiver: ts.Type,
): ts.Type {
  if (hostTypes.test(receiver.getSymbol()?.name ?? '')) return receiver;
  const key = ts.isPropertyAccessExpression(node)
    ? node.name.text
    : ts.isStringLiteralLike(node.argumentExpression)
      ? node.argumentExpression.text
      : '';
  const owner = key ? receiver.getProperty(key)?.declarations?.[0]?.parent : undefined;
  if (
    !owner ||
    !(ts.isInterfaceDeclaration(owner) || ts.isClassDeclaration(owner)) ||
    !owner.name ||
    !hostTypes.test(owner.name.text)
  )
    return receiver;
  const declared = checker.getSymbolAtLocation(owner.name);
  return declared ? checker.getDeclaredTypeOfSymbol(declared) : receiver;
}
/** Report the one erased access a node performs, if it performs one. */
export function erasedHostAccess(
  checker: ts.TypeChecker,
  node: ts.Node,
): ErasedHostAccess | undefined {
  if (ts.isElementAccessExpression(node) && !staticKey(checker, node.argumentExpression)) {
    const host = hostTypeName(checker, node.expression);
    if (host) return { kind: 'computed host member', assumption: host };
  }
  if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) {
    const host = erasure(checker, node);
    if (host) return { kind: 'host type erasure', assumption: host };
  }
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    listenerMethods.has(node.expression.name.text)
  ) {
    const [event] = node.arguments;
    const host = hostTypeName(checker, node.expression.expression);
    if (host && event && !staticKey(checker, event))
      return {
        kind: 'computed host event',
        assumption: host + '.' + node.expression.name.text,
      };
  }
  return undefined;
}
