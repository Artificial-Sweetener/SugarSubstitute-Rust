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
 * Recognize source that runs text as code or imports a module it computes.
 *
 * The other signatures read what the source spells. Code held in a string, and a module named
 * by an expression, can reach any Comfy member or module unseen, so each such site is reported
 * for an owner or a review.
 */
import ts from 'typescript';

const EVALUATORS = new Set(['eval', 'Function', 'importScripts']);
const TIMERS = new Set(['setTimeout', 'setInterval']);

const GLOBALS = new Set(['globalThis', 'window', 'self']);

/** The global a call names, bare or through the global object; a method of the same name is not it. */
function globalName(callee: ts.Expression): string | undefined {
  if (ts.isIdentifier(callee)) return callee.text;
  return ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    GLOBALS.has(callee.expression.text)
    ? callee.name.text
    : undefined;
}

/** A media type the compiler knows to be a script; a type only run time knows holds data. */
function scriptType(type: ts.Type): boolean {
  return (type.isUnion() ? type.types : [type]).some(
    (member) => member.isStringLiteral() && /(?:java|ecma)script/i.test(member.value),
  );
}

function scriptBlob(node: ts.NewExpression, checker: ts.TypeChecker): boolean {
  const options = node.arguments?.[1];
  return (
    !!options &&
    ts.isObjectLiteralExpression(options) &&
    options.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        property.name.getText() === 'type' &&
        scriptType(checker.getTypeAtLocation(property.initializer)),
    )
  );
}

/** Name the kind and subject of a site that evaluates text or imports a computed module. */
export function executableText(
  node: ts.Node,
  checker: ts.TypeChecker,
): readonly [string, string] | undefined {
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    const target = node.arguments[0];
    return target && !ts.isStringLiteralLike(target)
      ? ['computed module import', target.getText()]
      : undefined;
  }
  if (!ts.isCallExpression(node) && !ts.isNewExpression(node)) return;
  const first = node.arguments?.[0];
  if (
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'createElement' &&
    first &&
    ts.isStringLiteralLike(first) &&
    first.text.toLowerCase() === 'script'
  )
    return ['opaque script', 'script element'];
  const name = globalName(node.expression);
  if (!name) return;
  if (EVALUATORS.has(name)) return ['opaque script', name];
  if (
    TIMERS.has(name) &&
    first &&
    (ts.isStringLiteralLike(first) || ts.isTemplateExpression(first))
  )
    return ['opaque script', name];
  if (name === 'Blob' && ts.isNewExpression(node) && scriptBlob(node, checker))
    return ['opaque script', 'JavaScript Blob'];
  return undefined;
}
