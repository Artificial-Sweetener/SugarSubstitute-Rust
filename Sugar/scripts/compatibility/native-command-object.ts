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
/** Trace the live objects whose actions and dynamic labels SugarCubes replaces in place. */
import ts from 'typescript';

type Receiver = 'store' | 'command';

/** Resolve only the actual command store or an object returned by its lookup. */
function commandReceiver(
  checker: ts.TypeChecker,
  node: ts.Node,
  kind: Receiver,
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  const type = checker.getNonNullableType(checker.getTypeAtLocation(node));
  const expected = kind === 'store' ? 'HostCommandStore' : 'HostCommand';
  if (
    type
      .getSymbol()
      ?.declarations?.some(
        (d) =>
          ts.isInterfaceDeclaration(d) &&
          d.name.text === expected &&
          d
            .getSourceFile()
            .fileName.replaceAll('\\', '/')
            .endsWith('/affordance/ComfyCubeCommandAdapter.ts'),
      )
  )
    return true;
  if (ts.isIdentifier(node)) {
    const binding = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (binding && ts.isVariableDeclaration(binding) && binding.initializer)
      return commandReceiver(checker, binding.initializer, kind, seen);
  }
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer
  )
    return commandReceiver(checker, node.parent.initializer, kind, seen);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return commandReceiver(checker, node.expression, kind, seen);
  if (!ts.isCallExpression(node)) return false;
  if (kind === 'command') {
    const target = node.expression;
    if (ts.isPropertyAccessExpression(target) && target.name.text === 'getCommand')
      return commandReceiver(checker, target.expression, 'store', seen);
    if (
      ts.isElementAccessExpression(target) &&
      ts.isStringLiteralLike(target.argumentExpression) &&
      target.argumentExpression.text === 'getCommand'
    )
      return commandReceiver(checker, target.expression, 'store', seen);
    return false;
  }
  const declaration = checker.getResolvedSignature(node)?.declaration;
  const key = node.arguments[1];
  return (
    !!declaration &&
    ts.isFunctionDeclaration(declaration) &&
    declaration.name?.text === 'mountedComfyStore' &&
    declaration
      .getSourceFile()
      .fileName.replaceAll('\\', '/')
      .endsWith('/core/ComfyPiniaStores.ts') &&
    !!key &&
    ts.isStringLiteralLike(key) &&
    key.text === 'command'
  );
}

/** Identify the lookup, dispatch function and the two mutable label slots independently. */
export function nativeCommandObjectKind(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  name: string,
): string | undefined {
  if (name === 'getCommand' && commandReceiver(checker, receiver, 'store'))
    return 'host command store lookup';
  if (
    (name === 'function' || name === '_label' || name === '_menubarLabel') &&
    commandReceiver(checker, receiver, 'command')
  )
    return 'host command object member';
  return undefined;
}
