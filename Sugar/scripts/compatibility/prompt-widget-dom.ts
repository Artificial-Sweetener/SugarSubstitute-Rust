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
 * Trace SugarPrompt class and attribute selectors to the DOM nodes its widgets actually construct.
 */
import ts from 'typescript';

/** Restrict provenance to the shipped editor, which also contains lookups into CodeMirror. */
export const promptEditorRoot = 'frontend/sugarprompt/editor/src/';

interface WidgetElement {
  classes: Map<string, ts.Node>;
  booleanData: Map<string, ts.Node>;
}

/** Finite class strings, including the LoRA chip's conditional interaction classes. */
function classValues(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node)) return classValues(node.expression);
  if (ts.isConditionalExpression(node))
    return [...classValues(node.whenTrue), ...classValues(node.whenFalse)];
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const suffixes = classValues(node.right);
    return classValues(node.left).flatMap((prefix) => suffixes.map((suffix) => prefix + suffix));
  }
  return [];
}

/** Accept an immutable binding to an element allocated by the browser's Document.createElement. */
function createdElement(program: ts.Program, checker: ts.TypeChecker, node: ts.Expression) {
  if (!ts.isIdentifier(node)) return;
  const symbol = checker.getSymbolAtLocation(node);
  const binding = symbol?.valueDeclaration;
  if (
    !binding ||
    !ts.isVariableDeclaration(binding) ||
    !binding.initializer ||
    !ts.isVariableDeclarationList(binding.parent) ||
    !(binding.parent.flags & ts.NodeFlags.Const)
  )
    return;
  let value = binding.initializer;
  while (
    ts.isParenthesizedExpression(value) ||
    (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.EqualsToken)
  )
    value = ts.isParenthesizedExpression(value) ? value.expression : value.right;
  if (
    !ts.isCallExpression(value) ||
    !ts.isPropertyAccessExpression(value.expression) ||
    value.expression.name.text !== 'createElement'
  )
    return;
  const declaration = checker.getResolvedSignature(value)?.declaration;
  if (
    declaration &&
    program.isSourceFileDefaultLibrary(declaration.getSourceFile()) &&
    ts.isInterfaceDeclaration(declaration.parent) &&
    declaration.parent.name.text === 'Document'
  )
    return symbol;
}

export interface WidgetSelectorSource {
  selector: string;
  declaration: ts.Node;
}

/** Index the class and dataset writes on each distinct element binding before visiting lookups. */
export function promptWidgetSelectors(program: ts.Program, sources: readonly ts.SourceFile[]) {
  const checker = program.getTypeChecker();
  const elements = new Map<ts.Symbol, WidgetElement>();
  function visit(node: ts.Node): void {
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left)
    ) {
      const target = node.left;
      const dataset =
        ts.isPropertyAccessExpression(target.expression) &&
        target.expression.name.text === 'dataset'
          ? target.expression
          : undefined;
      const symbol =
        (dataset || target.name.text === 'className') &&
        createdElement(program, checker, dataset?.expression ?? target.expression);
      if (symbol) {
        const element = elements.get(symbol) ?? {
          classes: new Map<string, ts.Node>(),
          booleanData: new Map<string, ts.Node>(),
        };
        elements.set(symbol, element);
        if (!dataset) {
          for (const value of classValues(node.right)) {
            for (const name of value.split(/\s+/)) {
              if (/^sp-[\w-]+$/.test(name)) element.classes.set(name, target);
            }
          }
        } else if (
          ts.isCallExpression(node.right) &&
          node.right.arguments[0] &&
          ts.isIdentifier(node.right.expression) &&
          node.right.expression.text === 'String'
        ) {
          const conversion = checker.getResolvedSignature(node.right)?.declaration;
          const value = checker.getTypeAtLocation(node.right.arguments[0]);
          if (
            conversion &&
            program.isSourceFileDefaultLibrary(conversion.getSourceFile()) &&
            value.flags & ts.TypeFlags.BooleanLike
          ) {
            for (const flag of [false, true]) {
              const literal = flag ? checker.getTrueType() : checker.getFalseType();
              if (checker.isTypeAssignableTo(literal, value))
                element.booleanData.set(target.name.text + '=' + String(flag), target);
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const source of sources) visit(source);
  return (selectorList: string): WidgetSelectorSource[] => {
    const sources: WidgetSelectorSource[] = [];
    for (const part of selectorList.split(',')) {
      const selector = part.trim();
      const match = /^\.(sp-[\w-]+)(?:\[data-([a-z]+)=(["'])(true|false)\3\])?$/.exec(selector);
      if (!match?.[1]) return [];
      const found: ts.Node[] = [];
      for (const element of elements.values()) {
        const declared = element.classes.get(match[1]);
        if (!declared) continue;
        if (match[2]) {
          const attribute = element.booleanData.get(match[2] + '=' + String(match[4]));
          if (!attribute) continue;
          found.push(attribute);
        }
        found.push(declared);
      }
      if (!found.length) return [];
      for (const declaration of found) sources.push({ selector, declaration });
    }
    return sources;
  };
}
