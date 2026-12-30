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
/** Resolve HTTP methods from the options and arguments used to construct a single request. */
import ts from 'typescript';

export type RequestArguments = ReadonlyMap<ts.ParameterDeclaration, ts.Expression | undefined>;
type Callers = (declaration: ts.SignatureDeclaration) => readonly ts.CallExpression[];

function unwrap(value: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(value) ||
    ts.isAsExpression(value) ||
    ts.isSatisfiesExpression(value) ||
    ts.isNonNullExpression(value)
  )
    value = value.expression;
  return value;
}

/** Whether a call hands its argument to an authored function that only reads fields of it. */
function handedToReader(
  checker: ts.TypeChecker,
  argument: ts.Identifier,
  seen: ReadonlySet<ts.Node> = new Set(),
): boolean {
  const call = argument.parent;
  if (!ts.isCallExpression(call) || call.expression === argument) return false;
  const fn = checker.getResolvedSignature(call)?.declaration;
  const index = call.arguments.indexOf(argument);
  if (!fn || !('body' in fn) || !fn.body || call.arguments.slice(0, index).some(ts.isSpreadElement))
    return false;
  const param = fn.parameters[index];
  if (!param || param.dotDotDotToken || !ts.isIdentifier(param.name) || seen.has(param))
    return false;
  const received = param.name;
  const symbol = checker.getSymbolAtLocation(received);
  const next = new Set(seen).add(param);
  const escapes = (node: ts.Node): boolean | undefined => {
    if (ts.isShorthandPropertyAssignment(node) && node.name.text === received.text) return true;
    if (
      ts.isIdentifier(node) &&
      node !== received &&
      node.text === received.text &&
      checker.getSymbolAtLocation(node) === symbol &&
      !onlyInspected(node) &&
      !handedToReader(checker, node, next)
    )
      return true;
    return ts.forEachChild(node, escapes);
  };
  return !escapes(fn);
}

/** Whether a name is only asked for its presence or for one of its fields, never written or passed on. */
function onlyInspected(name: ts.Identifier): boolean {
  const site = name.parent;
  if (ts.isPrefixUnaryExpression(site)) return site.operator === ts.SyntaxKind.ExclamationToken;
  if (ts.isIfStatement(site)) return true;
  if (ts.isConditionalExpression(site)) return site.condition === name;
  if (ts.isBinaryExpression(site))
    return (
      (site.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && site.left === name) ||
      site.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      site.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
    );
  if (!ts.isPropertyAccessExpression(site) || site.expression !== name) return false;
  const use = site.parent;
  if (ts.isBinaryExpression(use) && use.left === site)
    return (
      use.operatorToken.kind < ts.SyntaxKind.FirstAssignment ||
      use.operatorToken.kind > ts.SyntaxKind.LastAssignment
    );
  return (
    ts.isPropertyAccessExpression(use) ||
    ts.isParenthesizedExpression(use) ||
    ts.isBinaryExpression(use) ||
    ts.isIfStatement(use) ||
    ts.isConditionalExpression(use) ||
    ts.isReturnStatement(use)
  );
}

/** Keep mutable option bags opaque if any other code can observe or modify the local binding. */
function stableReference(
  checker: ts.TypeChecker,
  name: ts.Identifier,
  reference: ts.Identifier,
  scalar: boolean,
): boolean {
  const symbol = checker.getSymbolAtLocation(name);
  let scope: ts.Node = name;
  while (scope.parent && !ts.isFunctionLike(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
  const another = (node: ts.Node): boolean | undefined => {
    if (ts.isIdentifier(node) && node !== name && node !== reference && node.text === name.text) {
      const use = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node);
      if (symbol && symbol === use) {
        const site = node.parent;
        const read =
          ts.isShorthandPropertyAssignment(site) ||
          (ts.isPropertyAssignment(site) && site.initializer === node) ||
          ts.isReturnStatement(site) ||
          (ts.isCallExpression(site) && site.arguments.some((arg) => arg === node)) ||
          (ts.isBinaryExpression(site) &&
            [
              ts.SyntaxKind.EqualsEqualsEqualsToken,
              ts.SyntaxKind.ExclamationEqualsEqualsToken,
            ].includes(site.operatorToken.kind));
        if (!(scalar && read) && !onlyInspected(node) && !handedToReader(checker, node))
          return true;
      }
    }
    return ts.forEachChild(node, another);
  };
  return !another(scope);
}

export class RequestMethods {
  constructor(
    private readonly checker: ts.TypeChecker,
    private readonly callers: Callers,
  ) {}

  /** Reuse the very same invocation when resolving a path and its associated options or method. */
  arguments(
    fn: ts.SignatureDeclaration,
    args: readonly ts.Expression[],
    bindings: RequestArguments,
  ): RequestArguments {
    const result = new Map(bindings);
    fn.parameters.forEach((param, index) => {
      const arg = args[index];
      result.set(param, !arg || this.undefinedValue(arg) ? (param.initializer ?? arg) : arg);
    });
    return result;
  }

  private undefinedValue(value: ts.Expression): boolean {
    return !!(this.checker.getTypeAtLocation(value).flags & ts.TypeFlags.Undefined);
  }

  /** Follow a value through a parameter or an unescaped constant. Unknown inputs stay explicit. */
  private alternatives(
    value: ts.Identifier,
    bindings: RequestArguments,
    seen: Set<ts.Node>,
    inherited: readonly string[],
    options: boolean,
  ): string[] {
    const symbol = ts.isShorthandPropertyAssignment(value.parent)
      ? this.checker.getShorthandAssignmentValueSymbol(value.parent)
      : this.checker.getSymbolAtLocation(value);
    const decl = symbol?.valueDeclaration;
    const follow = (arg: ts.Expression | undefined, actuals: RequestArguments) =>
      this.evaluate(arg, actuals, seen, inherited, options);
    if (decl && ts.isParameter(decl) && ts.isFunctionLike(decl.parent)) {
      if (!ts.isIdentifier(decl.name) || !stableReference(this.checker, decl.name, value, !options))
        return ['*'];
      if (bindings.has(decl)) return follow(bindings.get(decl), bindings);
      const found = this.callers(decl.parent).flatMap((call) => {
        const actuals = this.arguments(decl.parent, call.arguments, bindings);
        return follow(actuals.get(decl), actuals);
      });
      // Public helpers can also receive a RequestInit supplied outside the indexed implementation.
      const privateMethod = decl.parent.name && ts.isPrivateIdentifier(decl.parent.name);
      if (!privateMethod || !found.length) {
        found.push('*');
        if (decl.initializer || decl.questionToken)
          found.push(...follow(decl.initializer, bindings));
      }
      return found;
    }
    if (
      decl &&
      ts.isVariableDeclaration(decl) &&
      ts.isIdentifier(decl.name) &&
      decl.initializer &&
      ts.isVariableDeclarationList(decl.parent) &&
      decl.parent.flags & ts.NodeFlags.Const &&
      stableReference(this.checker, decl.name, value, !options)
    )
      return follow(decl.initializer, bindings);
    return ['*'];
  }

  /** Resolve a tested null/undefined value only when the address's actual arguments establish it. */
  private branch(condition: ts.Expression, bindings: RequestArguments): boolean | undefined {
    if (
      !ts.isBinaryExpression(condition) ||
      ![ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(
        condition.operatorToken.kind,
      )
    )
      return;
    const right = condition.right;
    if (right.kind !== ts.SyntaxKind.NullKeyword && !this.undefinedValue(right)) return;
    let left: ts.Expression | undefined = condition.left;
    const visited = new Set<ts.Node>();
    while (left && ts.isIdentifier(left)) {
      const decl = this.checker.getSymbolAtLocation(left)?.valueDeclaration;
      if (!decl || !ts.isParameter(decl) || !bindings.has(decl) || visited.has(decl)) break;
      if (!ts.isIdentifier(decl.name) || !stableReference(this.checker, decl.name, left, true))
        return;
      visited.add(decl);
      left = bindings.get(decl);
    }
    const kind =
      !left || this.undefinedValue(left)
        ? 'undefined'
        : left.kind === ts.SyntaxKind.NullKeyword
          ? 'null'
          : ts.isObjectLiteralExpression(left) ||
              ts.isArrayLiteralExpression(left) ||
              ts.isStringLiteralLike(left) ||
              ts.isNumericLiteral(left)
            ? 'value'
            : null;
    if (!kind) return;
    const equal = kind === (right.kind === ts.SyntaxKind.NullKeyword ? 'null' : 'undefined');
    return condition.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ? equal : !equal;
  }

  /** Keep the request method and source address in the same call context. */
  methods(options: ts.Expression | undefined, bindings: RequestArguments): string[] {
    return [...new Set(this.evaluate(options, bindings, new Set(), ['GET'], true))];
  }

  private evaluate(
    input: ts.Expression | undefined,
    bindings: RequestArguments,
    seen: Set<ts.Node>,
    inherited: readonly string[],
    options: boolean,
  ): string[] {
    if (!input || this.undefinedValue(input)) return options ? [...inherited] : ['GET'];
    const value = unwrap(input);
    if (seen.has(value)) return ['*'];
    const next = new Set(seen).add(value);
    const follow = (arg: ts.Expression, previous = inherited, bag = options) =>
      this.evaluate(arg, bindings, next, previous, bag);
    if (ts.isConditionalExpression(value)) {
      const known = this.branch(value.condition, bindings);
      if (known !== undefined) return follow(known ? value.whenTrue : value.whenFalse);
      const left = new Set(follow(value.whenTrue));
      const right = new Set(follow(value.whenFalse));
      return left.size === right.size && [...left].every((method) => right.has(method))
        ? [...left]
        : ['*'];
    }
    if (!options && ts.isStringLiteralLike(value)) {
      const standard = value.text.toUpperCase();
      return [
        ['DELETE', 'GET', 'HEAD', 'OPTIONS', 'POST', 'PUT'].includes(standard)
          ? standard
          : value.text,
      ];
    }
    if (ts.isIdentifier(value)) return this.alternatives(value, bindings, next, inherited, options);
    if (!options || !ts.isObjectLiteralExpression(value)) return ['*'];
    let methods = [...inherited];
    for (const property of value.properties) {
      if (ts.isSpreadAssignment(property)) {
        methods = follow(property.expression, methods);
        continue;
      }
      const key = ts.isComputedPropertyName(property.name)
        ? this.checker.getTypeAtLocation(property.name.expression)
        : null;
      if (key && !key.isStringLiteral()) {
        methods = ['*'];
        continue;
      }
      const name = key?.isStringLiteral()
        ? key.value
        : property.name.getText().replace(/^['"]|['"]$/g, '');
      if (name !== 'method') continue;
      const method = ts.isPropertyAssignment(property)
        ? property.initializer
        : ts.isShorthandPropertyAssignment(property)
          ? property.name
          : undefined;
      methods = method ? follow(method, ['GET'], false) : ['*'];
    }
    return methods;
  }
}
