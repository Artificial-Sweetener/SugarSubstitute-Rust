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
/** Follow Comfy application, canvas, UI and workspace registry receivers through source aliases. */
import ts from 'typescript';

/** Identify a native application receiver, including a local alias of the injected app. */
export function fromComfyApp(checker: ts.TypeChecker, node: ts.Node, seen: Set<ts.Node>): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (
    checker.getNonNullableType(checker.getTypeAtLocation(node)).getSymbol()?.name ===
      'ComfyApplication' ||
    /(?:^|\.#?)(?:app|appRecord|application|comfyApp|host)$/.test(node.getText())
  )
    return true;
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer
  )
    return fromComfyApp(checker, node.parent.initializer, seen);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
      return fromComfyApp(checker, declaration.initializer, seen);
  }
  return false;
}

/** Recognize a guarded raw graph read on the same live application, preserving the second read. */
export function graphFromCheckedApplication(checker: ts.TypeChecker, receiver: ts.Node): boolean {
  const access = receiver.parent;
  const choice = access.parent;
  if (
    !ts.isConditionalExpression(choice) ||
    choice.whenTrue !== access ||
    choice.whenFalse.kind !== ts.SyntaxKind.NullKeyword ||
    !ts.isCallExpression(choice.condition)
  )
    return false;
  const guard = choice.condition;
  const declaration = checker.getResolvedSignature(guard)?.declaration;
  if (
    !declaration ||
    !ts.isFunctionDeclaration(declaration) ||
    declaration.name?.text !== 'isRecord' ||
    !declaration
      .getSourceFile()
      .fileName.replaceAll('\\', '/')
      .endsWith('/frontend/comfyui/ui/types/common.ts')
  )
    return false;
  let value = receiver;
  while (ts.isParenthesizedExpression(value) || ts.isAsExpression(value)) value = value.expression;
  return (
    guard.arguments[0]?.getText() === value.getText() &&
    (fromComfyApp(checker, value, new Set()) ||
      (ts.isCallExpression(value) && value.expression.getText() === 'readApp'))
  );
}

/** Follow the native app's canvas or UI object through local aliases and common record guards. */
export function fromComfyField(
  checker: ts.TypeChecker,
  node: ts.Node,
  field: 'ui' | 'canvas',
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (
    checker.getNonNullableType(checker.getTypeAtLocation(node)).getSymbol()?.name ===
    (field === 'ui' ? 'ComfyUi' : 'ComfyCanvas')
  )
    return true;
  if (
    field === 'canvas' &&
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'requireRecord' &&
    node.arguments[0]
  )
    return fromComfyField(checker, node.arguments[0], field, seen);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return fromComfyField(checker, node.expression, field, seen);
  if (ts.isConditionalExpression(node))
    return (
      fromComfyField(checker, node.whenTrue, field, seen) ||
      fromComfyField(checker, node.whenFalse, field, seen)
    );
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer
  )
    return fromComfyField(checker, node.parent.initializer, field, seen);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (
      declaration &&
      ts.isBindingElement(declaration) &&
      (declaration.propertyName ?? declaration.name).getText() === field
    ) {
      const binding = declaration.parent.parent;
      return (
        ts.isVariableDeclaration(binding) &&
        !!binding.initializer &&
        fromComfyApp(checker, binding.initializer, seen)
      );
    }
    return (
      !!declaration &&
      ts.isVariableDeclaration(declaration) &&
      !!declaration.initializer &&
      fromComfyField(checker, declaration.initializer, field, seen)
    );
  }
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return false;
  const key = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
  if (!(ts.isIdentifier(key) || ts.isStringLiteralLike(key)) || key.text !== field) return false;
  return fromComfyApp(checker, node.expression, seen);
}

const workspaceRegistries = {
  extensionManager: {
    types: ['ComfyExtensionServices', 'ComfyCommandManager'],
    owner: 'ComfyExtensionManager.ts',
    readers: [
      'rawComfyExtensionManager',
      'comfyExtensionManagerValue',
      'comfyExtensionManagerInApp',
      'comfyExtensionManager',
    ],
  },
  workflow: {
    types: ['ComfyWorkflowRegistry'],
    owner: 'ComfyWorkflowStore.ts',
    readers: ['rawComfyWorkflowStore', 'comfyWorkflowStoreOr'],
  },
  sidebarTab: {
    types: ['ComfySidebarState'],
    owner: 'ComfySidebarStore.ts',
    readers: ['comfySidebarStore'],
  },
  command: {
    types: ['ComfyNativeCommandService'],
    owner: 'ComfyCommandService.ts',
    readers: ['rawComfyCommandService', 'comfyCommandServiceOr'],
  },
};

/** Resolve a helper call whose parameter indexes the native manager in its returned expression. */
export function indexedWorkspaceRegistry(checker: ts.TypeChecker, call: ts.CallExpression) {
  for (const [index, argument] of call.arguments.entries()) {
    const key = checker.getTypeAtLocation(argument);
    if (!key.isStringLiteral() || !['workflow', 'command', 'sidebarTab'].includes(key.value))
      continue;
    const declaration = checker.getResolvedSignature(call)?.declaration;
    if (
      !declaration ||
      !(ts.isMethodDeclaration(declaration) || ts.isFunctionDeclaration(declaration)) ||
      !declaration.body
    )
      continue;
    const parameter = declaration.parameters[index];
    if (!parameter || !ts.isIdentifier(parameter.name)) continue;
    const symbol = checker.getSymbolAtLocation(parameter.name);
    const receiverOf = (value: ts.Expression): ts.Expression | undefined => {
      if (ts.isParenthesizedExpression(value) || ts.isAsExpression(value))
        return receiverOf(value.expression);
      if (ts.isConditionalExpression(value))
        return receiverOf(value.whenTrue) ?? receiverOf(value.whenFalse);
      if (
        ts.isElementAccessExpression(value) &&
        checker.getSymbolAtLocation(value.argumentExpression) === symbol &&
        fromWorkspaceRegistry(checker, value.expression, 'extensionManager')
      )
        return value.expression;
      return undefined;
    };
    for (const statement of declaration.body.statements) {
      if (!ts.isReturnStatement(statement) || !statement.expression) continue;
      const receiver = receiverOf(statement.expression);
      if (receiver) return { argument, key: key.value, receiver };
    }
  }
  return undefined;
}

/** Follow a manager or one of its stores through the host field, an owned reader or a local alias. */
function fromWorkspaceRegistry(
  checker: ts.TypeChecker,
  node: ts.Node,
  field: keyof typeof workspaceRegistries,
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  const type = checker.getNonNullableType(checker.getTypeAtLocation(node));
  const registry = workspaceRegistries[field];
  if (registry.types.includes(type.getSymbol()?.name ?? '')) return true;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return fromWorkspaceRegistry(checker, node.expression, field, seen);
  if (ts.isConditionalExpression(node))
    return (
      fromWorkspaceRegistry(checker, node.whenTrue, field, seen) ||
      fromWorkspaceRegistry(checker, node.whenFalse, field, seen)
    );
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer
  )
    return fromWorkspaceRegistry(checker, node.parent.initializer, field, seen);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
      return fromWorkspaceRegistry(checker, declaration.initializer, field, seen);
    if (
      declaration &&
      ts.isBindingElement(declaration) &&
      (declaration.propertyName ?? declaration.name).getText() === field &&
      ts.isVariableDeclaration(declaration.parent.parent) &&
      declaration.parent.parent.initializer
    ) {
      return field === 'extensionManager'
        ? fromComfyApp(checker, declaration.parent.parent.initializer, new Set())
        : fromWorkspaceRegistry(
            checker,
            declaration.parent.parent.initializer,
            'extensionManager',
            seen,
          );
    }
  }
  if (ts.isCallExpression(node)) {
    const declaration = checker.getResolvedSignature(node)?.declaration;
    if (field !== 'extensionManager' && indexedWorkspaceRegistry(checker, node)?.key === field)
      return true;
    if (!declaration || !ts.isFunctionDeclaration(declaration)) return false;
    return (
      declaration
        .getSourceFile()
        .fileName.replaceAll('\\', '/')
        .endsWith('/core/' + registry.owner) &&
      registry.readers.includes(declaration.name?.text ?? '')
    );
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const name = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isStringLiteralLike(node.argumentExpression)
        ? node.argumentExpression.text
        : undefined;
    if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const symbol = checker.getSymbolAtLocation(node.name);
      const declaration = symbol?.valueDeclaration;
      if (
        declaration &&
        ts.isPropertyDeclaration(declaration) &&
        ts.isClassLike(declaration.parent)
      ) {
        if (
          declaration.initializer &&
          fromWorkspaceRegistry(checker, declaration.initializer, field, seen)
        )
          return true;
        const constructor = declaration.parent.members.find(ts.isConstructorDeclaration);
        const assignsRegistry = (child: ts.Node): boolean => {
          if (
            ts.isBinaryExpression(child) &&
            child.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            ts.isPropertyAccessExpression(child.left) &&
            child.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
            checker.getSymbolAtLocation(child.left.name) === symbol
          )
            return fromWorkspaceRegistry(checker, child.right, field, seen);
          return ts.forEachChild(child, (node) => assignsRegistry(node) || undefined) ?? false;
        };
        if (constructor?.body && assignsRegistry(constructor.body)) return true;
      }
    }
    if (name === field)
      return field === 'extensionManager'
        ? fromComfyApp(checker, node.expression, new Set())
        : fromWorkspaceRegistry(checker, node.expression, 'extensionManager', seen);
  }
  return false;
}

/** Classify a registry operation only when the receiver resolves to the owning native store. */
export function workspaceMemberKind(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  name: string,
): string | null {
  if (name === 'extensionManager' && fromComfyApp(checker, receiver, new Set()))
    return 'host extension registry';
  if (name === 'sidebarTab' && fromWorkspaceRegistry(checker, receiver, 'extensionManager'))
    return 'host sidebar registry';
  if (
    ['activeSidebarTabId', 'toggleSidebarTab', 'sidebarTabs'].includes(name) &&
    fromWorkspaceRegistry(checker, receiver, 'sidebarTab')
  )
    return 'host sidebar state';
  if (name === 'workflow' && fromWorkspaceRegistry(checker, receiver, 'extensionManager'))
    return 'host workflow registry';
  if (name === '$subscribe') {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    if (
      type.getSymbol()?.name === 'ComfyObservableStore' ||
      fromWorkspaceRegistry(checker, receiver, 'workflow') ||
      fromWorkspaceRegistry(checker, receiver, 'extensionManager') ||
      (!type.getProperty(name) &&
        (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
    )
      return 'host store subscription';
  }
  if (name === 'command' && fromWorkspaceRegistry(checker, receiver, 'extensionManager'))
    return 'host command service';
  if (name === 'execute' && fromWorkspaceRegistry(checker, receiver, 'command'))
    return 'host command executor';
  if (name === 'reorderWorkflows' && fromWorkspaceRegistry(checker, receiver, 'workflow'))
    return 'host workflow reorder';
  if (name === 'openWorkflows' && fromWorkspaceRegistry(checker, receiver, 'workflow'))
    return 'host open workflows';
  if (name === 'isBusy' && fromWorkspaceRegistry(checker, receiver, 'workflow'))
    return 'host workflow busy state';
  if (name === 'activeWorkflow' && fromWorkspaceRegistry(checker, receiver, 'workflow'))
    return 'host selected workflow';
  return null;
}
