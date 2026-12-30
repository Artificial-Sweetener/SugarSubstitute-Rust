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
import { hostLiteral } from './frontend-host-signatures.js';
import type { HostRequestRoutes } from './host-request-routes.js';
import { productRoute, registrationPath } from './product-routes.js';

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

/** Resolve named API imports and immutable local aliases without trusting a receiver's spelling. */
export function isInstalledApi(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  seen = new Set<ts.Node>(),
): boolean {
  if (!ts.isIdentifier(receiver) || seen.has(receiver)) return false;
  seen.add(receiver);
  const declarations = checker.getSymbolAtLocation(receiver)?.declarations;
  if (declarations?.length !== 1 || !declarations[0]) return false;
  const declaration = declarations[0];
  if (ts.isImportSpecifier(declaration)) {
    const clause = declaration.parent.parent;
    const source = clause.parent.moduleSpecifier;
    return (
      !declaration.isTypeOnly &&
      !clause.isTypeOnly &&
      (declaration.propertyName ?? declaration.name).text === 'api' &&
      ts.isStringLiteral(source) &&
      source.text === '/scripts/api.js'
    );
  }
  return (
    ts.isVariableDeclaration(declaration) &&
    ts.isVariableDeclarationList(declaration.parent) &&
    !!(declaration.parent.flags & ts.NodeFlags.Const) &&
    !!declaration.initializer &&
    isInstalledApi(checker, declaration.initializer, seen)
  );
}

/** Trace a transport invocation independently from the named route or event it consumes. */
function transportOperation(
  checker: ts.TypeChecker,
  access: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  key: string,
): { publicCall: string | undefined; targets: string[] } | undefined {
  if (
    !['fetchApi', 'addEventListener', 'removeEventListener', 'dispatchCustomEvent'].includes(key) ||
    !ts.isCallExpression(access.parent) ||
    access.parent.expression !== access
  )
    return;
  const imported = isInstalledApi(checker, access.expression);
  const declared =
    key === 'fetchApi' &&
    checker
      .getNonNullableType(checker.getTypeAtLocation(access.expression))
      .getProperty(key)
      ?.declarations?.some((decl) => {
        if (!ts.isInterfaceDeclaration(decl.parent)) return false;
        const path = '/' + decl.getSourceFile().fileName.replaceAll('\\', '/');
        return (
          (decl.parent.name.text === 'ComfyQueueApi' &&
            path.endsWith('/frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.ts')) ||
          (decl.parent.name.text === 'ComfyHostApi' &&
            path.endsWith('/frontend/comfyui/ui/types/graph.ts'))
        );
      });
  if (!imported && !declared && !/(?:api|promptServer)$/i.test(access.expression.getText())) return;
  const publicCall =
    imported && (key === 'fetchApi' || key === 'addEventListener') ? 'api.' + key : undefined;
  const argument = access.parent.arguments[0];
  const type = argument && checker.getTypeAtLocation(argument);
  const types = type?.isUnion() ? type.types : type ? [type] : [];
  return {
    publicCall,
    targets: types.flatMap((value) => (value.isStringLiteral() ? [value.value] : [])),
  };
}

/** Identify private terminal methods on the imported client or the checked native log interface. */
export function nativeLogOperation(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  key: string,
): string | undefined {
  if (key !== 'subscribeLogs' && key !== 'getRawLogs') return;
  if (
    ts.isObjectBindingPattern(receiver) &&
    ts.isVariableDeclaration(receiver.parent) &&
    receiver.parent.initializer
  )
    receiver = receiver.parent.initializer;
  const declared = checker
    .getNonNullableType(checker.getTypeAtLocation(receiver))
    .getProperty(key)
    ?.declarations?.some(
      (declaration) =>
        declaration
          .getSourceFile()
          .fileName.replaceAll('\\', '/')
          .endsWith('/frontend/comfyui/ui/console/ComfyLogFeed.ts') &&
        ts.isInterfaceDeclaration(declaration.parent) &&
        declaration.parent.name.text === 'LogApi',
    );
  return declared || isInstalledApi(checker, receiver) ? 'host terminal feed method' : undefined;
}

/** Attribute each resolved address to its literal producer, irrespective of the invocation form. */
export function recordRequestAddress(
  requestRoutes: HostRequestRoutes,
  argument: ts.Expression,
  options: ts.Expression | undefined,
  record: (node: ts.Node, kind: string, assumption: string) => void,
): void {
  for (const source of requestRoutes.requests(argument, options)) {
    if (!/^\/(?!\/)/.test(source.path)) {
      record(
        source.node,
        'unresolved native request path',
        source.method + ' ' + source.node.getText(),
      );
      continue;
    }
    record(
      source.node,
      productRoute.test(source.path) ? 'extension request path' : 'native request path',
      source.method + ' ' + registrationPath(source.path),
    );
  }
}

/** Attribute a documented client operation and each independently consumed private route or event. */
export function recordTransport(
  checker: ts.TypeChecker,
  node: ts.PropertyAccessExpression | ts.ElementAccessExpression,
  key: string,
  requestRoutes: HostRequestRoutes,
  record: (
    node: ts.Node,
    kind: string,
    assumption: string,
    origin?: { public_call?: string },
  ) => void,
): string | undefined {
  const transport = transportOperation(checker, node, key);
  const publicCall = transport?.publicCall;
  if (publicCall) record(node, 'documented frontend call', publicCall, { public_call: publicCall });
  if (transport && key === 'fetchApi' && ts.isCallExpression(node.parent)) {
    const [argument, options] = node.parent.arguments;
    if (argument) recordRequestAddress(requestRoutes, argument, options, record);
  }
  for (const target of transport?.targets ?? []) {
    const productRequest = publicCall === 'api.fetchApi' && target.startsWith('/sugarcubes/');
    record(
      node.parent,
      'host transport',
      key + ' ' + target,
      productRequest ? { public_call: publicCall } : undefined,
    );
  }
  return publicCall;
}

/** Literals that name a private route or an event of ComfyUI's page, whatever they are passed to. */
const hostLandmarks: readonly [RegExp, string][] = [
  [/^(\/userdata)(?:[/?#]|$)/, 'host user file route'],
  [/^(\/jobs)(?:[/?#]|$)/, 'host job route'],
  [/^(\/(?:queue|history))(?:[/?#]|$)/, 'host prompt queue route'],
  [/^(\/(?:api\/)?view)(?:[?#]|$)/, 'host file view route'],
  [/^(\/(?:api\/)?upload\/image)(?:[?#]|$)/, 'host input image upload route'],
  [/^(vite:[A-Za-z]+)$/, 'host page event'],
];

/** Associate a module string, native route or page event literal with the owner supplying it. */
export function recordHostReference(
  node: ts.StringLiteralLike | ts.TemplateLiteralToken,
  record: (
    node: ts.Node,
    kind: string,
    assumption: string,
    origin?: { native_dependency: string },
  ) => void,
): void {
  let dependency: string | undefined;
  for (const [pattern, kind] of hostLandmarks) {
    const landmark = pattern.exec(node.text)?.[1];
    if (!landmark) continue;
    record(node, kind, landmark);
    dependency = kind + ' ' + landmark;
    break;
  }
  if (productRoute.test(node.text) || !hostLiteral.test(node.text)) return;
  const declaration = staticHostModule(node);
  if (declaration?.typeOnly) {
    record(node, 'frontend type import', node.text);
    return;
  }
  const bindings = declaration?.bindings;
  if (bindings?.length === 1) dependency = 'host module export ' + String(bindings[0]);
  record(
    node,
    'module, endpoint or setting',
    node.text,
    dependency ? { native_dependency: dependency } : undefined,
  );
  if (bindings?.length === 0) record(node, 'host module activation', node.text);
}
