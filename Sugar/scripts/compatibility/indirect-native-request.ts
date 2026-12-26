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
/** Recognize Comfy fetchApi calls that deliberately preserve the native receiver. */
import ts from 'typescript';
import { isInstalledApi } from './host-module-bindings.js';

function capturedFetch(
  checker: ts.TypeChecker,
  node: ts.Expression,
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) || ts.isAsExpression(node))
    return capturedFetch(checker, node.expression, seen);
  if (ts.isConditionalExpression(node)) {
    const branches = [node.whenTrue, node.whenFalse].filter(
      (value) => value.kind !== ts.SyntaxKind.NullKeyword,
    );
    return (
      branches.length > 0 && branches.every((value) => capturedFetch(checker, value, new Set(seen)))
    );
  }
  if (ts.isIdentifier(node)) {
    const decl = checker.getSymbolAtLocation(node)?.valueDeclaration;
    return (
      !!decl &&
      ts.isVariableDeclaration(decl) &&
      ts.isVariableDeclarationList(decl.parent) &&
      !!(decl.parent.flags & ts.NodeFlags.Const) &&
      !!decl.initializer &&
      capturedFetch(checker, decl.initializer, seen)
    );
  }
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'bind' &&
    node.arguments.length === 1
  )
    return capturedFetch(checker, node.expression.expression, seen);
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return false;
  const key = ts.isPropertyAccessExpression(node)
    ? node.name.text
    : checker.getTypeAtLocation(node.argumentExpression);
  if (typeof key !== 'string' && !key.isStringLiteral()) return false;
  if ((typeof key === 'string' ? key : key.value) !== 'fetchApi') return false;
  const receiver = node.expression;
  if (isInstalledApi(checker, receiver)) return true;
  const type = checker.getTypeAtLocation(receiver).getNonNullableType();
  const member = type.getProperty('fetchApi');
  if (member?.declarations?.length)
    return member.declarations.some((decl) => {
      const path = decl.getSourceFile().fileName.replaceAll('\\', '/');
      return (
        path.endsWith('frontend/comfyui/ui/types/graph.ts') ||
        path.endsWith('frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.ts')
      );
    });
  // Runtime-validated host ports retain their index signature even after checking the callable.
  return (
    !!checker.getIndexTypeOfType(type, ts.IndexKind.String) &&
    /(?:^|[.#])(?:api|comfy)$/i.test(receiver.getText())
  );
}

/** Recover the URL and options supplied to an installed client through a function adapter. */
export function indirectNativeRequest(
  checker: ts.TypeChecker,
  program: ts.Program,
  call: ts.CallExpression,
): readonly ts.Expression[] | undefined {
  const method = call.expression;
  if (ts.isIdentifier(method) || ts.isCallExpression(method))
    return capturedFetch(checker, method) ? call.arguments : undefined;
  if (!ts.isPropertyAccessExpression(method)) return;
  if (
    ['call', 'bind', 'apply'].includes(method.name.text) &&
    capturedFetch(checker, method.expression)
  ) {
    if (method.name.text !== 'apply') return call.arguments.slice(1);
    const list = call.arguments[1];
    if (list && ts.isArrayLiteralExpression(list)) return list.elements;
    return;
  }
  if (
    method.name.text !== 'apply' ||
    !ts.isIdentifier(method.expression) ||
    method.expression.text !== 'Reflect'
  )
    return;
  const declaration = checker.getResolvedSignature(call)?.declaration;
  const [target, , args] = call.arguments;
  if (
    target &&
    args &&
    declaration &&
    program.isSourceFileDefaultLibrary(declaration.getSourceFile()) &&
    ts.isArrayLiteralExpression(args) &&
    capturedFetch(checker, target)
  )
    return args.elements;
}
