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
 * Find the classes and ids that stylesheet text written in source selects.
 *
 * A rule can anchor on a Comfy class the selector signatures do not know. Every class or id in
 * selector position is reported unless it carries the pack's own prefix or another signature
 * already reports it. It is reported at the literal that spells it, so a selector constant
 * belongs to the module that declares it. Constants, concatenations and calls of functions
 * that return one expression are followed to their literals, with each argument bound to its
 * parameter. A selector the source computes any other way is reported where it is interpolated.
 */
import ts from 'typescript';
import { cssAtom, nativeDomLandmarks } from './frontend-host-signatures.js';

export interface StyleSelector {
  node: ts.Node;
  kind: 'style selector atom' | 'style selector attribute' | 'computed style selector';
  assumption: string;
  position: number;
}

interface Piece {
  start: number;
  text: string;
  node: ts.Node;
  // A parameter is spelled by the caller, whose call is read with the argument bound.
  origin: 'literal' | 'computed' | 'parameter';
}

interface Bound {
  expression: ts.Expression;
  scope: Scope;
}
type Scope = ReadonlyMap<ts.Symbol, Bound>;

// One character stands for an interpolation no source literal spells.
const COMPUTED = '\uE000';
const RULE = /([^{}]*)\{[^{}]*?(?:[\w-]+\s*:|\uE000)[^{}]*\}/g;
const ATOM = /[.#][A-Za-z_][\w-]*/g;
const PACK = /^[.#](?:sc-|sugarcubes-|sugarprompt-)/;
// The host signatures report a class by the prefix they know, so a longer name is theirs too.
const HOST = new RegExp(`^(?:${cssAtom.source})`);
const ATTRIBUTE = /\[\s*([\w-]+)\s*(?:[~|^$*]?=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s]*)))?[^\]]*\]/g;
// The host signatures report these data attributes themselves.
const OWN_ATTRIBUTE = /^data-(?:sc-|sugarcubes?-|testid$|node-id$|pc-name$|p-)/;
// A state attribute belongs to the pack when its element carries a pack class or is a pack host.
const OWN_ELEMENT = /[.#](?:sc-|sugarcubes-|sugarprompt-)|:host/;
const DEPTH = 24;
const reported = new Set<string>();

/** The one expression a function returns, when its result can be read without running it. */
function returned(declaration: ts.Node | undefined): ts.Expression | undefined {
  if (!declaration || !ts.isFunctionLike(declaration) || !('body' in declaration)) return;
  const body = declaration.body;
  if (!body) return;
  if (!ts.isBlock(body)) return body;
  const results: ts.ReturnStatement[] = [];
  const find = (node: ts.Node): void => {
    if (ts.isFunctionLike(node)) return;
    if (ts.isReturnStatement(node)) results.push(node);
    ts.forEachChild(node, find);
  };
  ts.forEachChild(body, find);
  return results.length === 1 ? results[0]?.expression : undefined;
}

class StyleText {
  readonly pieces: Piece[] = [];
  readonly #checker: ts.TypeChecker;
  readonly #open = new Set<ts.Node>();

  constructor(checker: ts.TypeChecker) {
    this.#checker = checker;
  }

  #push(text: string, node: ts.Node, origin: Piece['origin'] = 'literal'): void {
    const last = this.pieces.at(-1);
    this.pieces.push({ start: last ? last.start + last.text.length : 0, text, node, origin });
  }

  #within(key: ts.Node, expression: ts.Expression, scope: Scope): void {
    this.#open.add(key);
    this.append(expression, scope);
    this.#open.delete(key);
  }

  /** Append the text an expression evaluates to, following constants and calls to their literals. */
  append(expression: ts.Expression, scope: Scope): void {
    if (
      ts.isParenthesizedExpression(expression) ||
      ts.isAsExpression(expression) ||
      ts.isNonNullExpression(expression)
    )
      return this.append(expression.expression, scope);
    if (ts.isStringLiteralLike(expression) || ts.isNumericLiteral(expression))
      return this.#push(expression.text, expression);
    if (ts.isTemplateExpression(expression)) {
      this.#push(expression.head.text, expression.head);
      for (const span of expression.templateSpans) {
        this.append(span.expression, scope);
        this.#push(span.literal.text, span.literal);
      }
      return;
    }
    if (
      ts.isBinaryExpression(expression) &&
      expression.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      this.append(expression.left, scope);
      return this.append(expression.right, scope);
    }
    if (ts.isConditionalExpression(expression)) {
      // Either branch can be the selector; a list holds both.
      this.append(expression.whenTrue, scope);
      this.#push(',', expression);
      return this.append(expression.whenFalse, scope);
    }
    if (this.#open.size < DEPTH && !this.#open.has(expression)) {
      if (ts.isCallExpression(expression) && this.#call(expression, scope)) return;
      if (ts.isIdentifier(expression) || ts.isPropertyAccessExpression(expression)) {
        const origin = this.#reference(expression, scope);
        if (origin !== 'computed') {
          if (origin === 'parameter') this.#push(COMPUTED, expression, 'parameter');
          return;
        }
      }
    }
    this.#push(COMPUTED, expression, 'computed');
  }

  #reference(
    expression: ts.Identifier | ts.PropertyAccessExpression,
    scope: Scope,
  ): 'followed' | 'parameter' | 'computed' {
    let symbol = this.#checker.getSymbolAtLocation(
      ts.isIdentifier(expression) ? expression : expression.name,
    );
    if (symbol && symbol.flags & ts.SymbolFlags.Alias)
      symbol = this.#checker.getAliasedSymbol(symbol);
    if (!symbol) return 'computed';
    const bound = scope.get(symbol);
    if (bound) {
      this.#within(expression, bound.expression, bound.scope);
      return 'followed';
    }
    // A frozen object's members are mapped symbols, which keep only the declaration list.
    const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
    if (!declaration) return 'computed';
    if (ts.isParameter(declaration)) return returned(declaration.parent) ? 'parameter' : 'computed';
    const constant =
      (ts.isVariableDeclaration(declaration) &&
        ts.isVariableDeclarationList(declaration.parent) &&
        declaration.parent.flags & ts.NodeFlags.Const) ||
      ts.isPropertyAssignment(declaration);
    if (!constant || !declaration.initializer || this.#open.has(declaration)) return 'computed';
    this.#within(declaration, declaration.initializer, scope);
    return 'followed';
  }

  #call(expression: ts.CallExpression, scope: Scope): boolean {
    const callee = expression.expression;
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === 'trim') {
      this.append(callee.expression, scope);
      return true;
    }
    if (
      ts.isPropertyAccessExpression(callee) &&
      callee.name.text === 'join' &&
      ts.isArrayLiteralExpression(callee.expression)
    ) {
      const separator = expression.arguments[0];
      callee.expression.elements.forEach((element, index) => {
        if (index) {
          if (separator) this.append(separator, scope);
          else this.#push(',', expression);
        }
        this.append(element, scope);
      });
      return true;
    }
    const declaration = this.#checker.getResolvedSignature(expression)?.declaration;
    const result = returned(declaration);
    if (!declaration || !result || !ts.isFunctionLike(declaration)) return false;
    if (this.#open.has(declaration)) return false;
    const inner = new Map<ts.Symbol, Bound>();
    declaration.parameters.forEach((parameter, index) => {
      const symbol = ts.isIdentifier(parameter.name)
        ? this.#checker.getSymbolAtLocation(parameter.name)
        : undefined;
      const argument = expression.arguments[index];
      if (symbol && argument) inner.set(symbol, { expression: argument, scope });
      else if (symbol && parameter.initializer)
        inner.set(symbol, { expression: parameter.initializer, scope: inner });
    });
    this.#within(declaration, result, inner);
    return true;
  }
}

/** Blank attribute selectors and quoted text so a value such as "a.b" spells no class. */
function selectorText(value: string): string {
  return value.replace(/\[[^\]]*\]|"[^"]*"|'[^']*'/g, (part) =>
    // An attribute the source computes whole stays visible as a computed selector.
    /^\[\s*\uE000/.test(part) ? part.replace(/[^\uE000]/g, ' ') : ' '.repeat(part.length),
  );
}

/** Name a computed expression by its receivers and calls, which survive reformatting. */
function outline(node: ts.Node): string {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return outline(node.expression) + '.' + node.name.text;
  if (ts.isCallExpression(node)) return outline(node.expression) + '()';
  if (ts.isElementAccessExpression(node)) return outline(node.expression) + '[]';
  if (ts.isArrayLiteralExpression(node)) return '[]';
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return outline(node.expression);
  return 'expression';
}

/** The compound selector around an offset: the simple selectors that name one element. */
function compound(selectors: string, offset: number): string {
  const start = selectors.slice(0, offset).search(/[^\s>+~,(]*$/);
  const length = selectors.slice(offset).search(/[\s>+~,)]|$/);
  return selectors.slice(start, offset + length);
}

/** Where a piece's literal spells a name, or the literal's start when another piece completes it. */
function spelled(piece: Piece, name: string): number {
  const source = piece.node.getSourceFile();
  return piece.node.getStart(source) + Math.max(piece.node.getText(source).indexOf(name), 0);
}

function* selectorsIn(node: ts.Expression, checker: ts.TypeChecker): Iterable<StyleSelector> {
  const style = new StyleText(checker);
  style.append(node, new Map());
  const whole = style.pieces.map((piece) => piece.text).join('');
  const at = (offset: number): Piece | undefined =>
    style.pieces.find((piece) => piece.start <= offset && offset < piece.start + piece.text.length);
  for (const rule of whole.matchAll(RULE)) {
    const prelude = rule[1] ?? '';
    const selectors = prelude.slice(prelude.lastIndexOf(';') + 1);
    const base = rule.index + prelude.length - selectors.length;
    const visible = selectorText(selectors);
    for (const match of visible.matchAll(ATOM)) {
      const atom = match[0];
      // The name's literal spells the class even when another literal supplies its dot.
      const piece = at(base + match.index + 1);
      if (!piece || PACK.test(atom) || HOST.test(atom)) continue;
      if (!nativeDomLandmarks(atom)[Symbol.iterator]().next().done) continue;
      // A class the source completes at run time is reported by the part it spells.
      const completed = visible[match.index + atom.length] === COMPUTED;
      yield {
        node: piece.node,
        kind: 'style selector atom',
        assumption: completed ? atom + '${}' : atom,
        position: spelled(piece, atom),
      };
    }
    for (const match of selectors.matchAll(ATTRIBUTE)) {
      const name = match[1] ?? '';
      const value = match[2] ?? match[3] ?? match[4] ?? '';
      const piece = at(base + match.index + 1);
      if (!piece) continue;
      const position = spelled(piece, name === 'class' || name === 'id' ? value : name);
      if (name === 'class' || name === 'id') {
        const atom = (name === 'class' ? '.' : '#') + value.replace(COMPUTED, '${}');
        if (PACK.test(atom) || HOST.test(atom)) continue;
        yield { node: piece.node, kind: 'style selector atom', assumption: atom, position };
      } else if (
        name.startsWith('data-') &&
        !OWN_ATTRIBUTE.test(name) &&
        !OWN_ELEMENT.test(compound(visible, match.index))
      )
        yield { node: piece.node, kind: 'style selector attribute', assumption: name, position };
    }
    for (const match of visible.matchAll(new RegExp(COMPUTED, 'g'))) {
      const piece = at(base + match.index);
      if (piece?.origin !== 'computed' || /[.#][\w-]+$/.test(visible.slice(0, match.index)))
        continue;
      const source = piece.node.getSourceFile();
      yield {
        node: piece.node,
        kind: 'computed style selector',
        assumption: outline(piece.node),
        position: piece.node.getStart(source),
      };
    }
  }
}

/** Report each unprefixed class, id and computed selector in the rules a string expression holds. */
export function* styleSelectors(node: ts.Node, checker: ts.TypeChecker): Iterable<StyleSelector> {
  const concatenation = (value: ts.Node): boolean =>
    ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken;
  // A concatenation is read once, whole; its operands alone hold no complete rule.
  if (
    !(
      ts.isStringLiteralLike(node) ||
      ts.isTemplateExpression(node) ||
      ts.isCallExpression(node) ||
      concatenation(node)
    ) ||
    concatenation(node.parent)
  )
    return;
  for (const found of selectorsIn(node as ts.Expression, checker)) {
    const key = [found.node.getSourceFile().fileName, found.position, found.assumption].join('\n');
    if (reported.has(key)) continue;
    reported.add(key);
    yield found;
  }
}
