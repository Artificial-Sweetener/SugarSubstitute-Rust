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
/** Locate the authored CSS names and semantic theme roles observed by the installed-host suite. */
import ts from 'typescript';
import productCssPrefixes from '../../tests/comfy_contract/support/product-css-prefixes.json' with { type: 'json' };

interface StyleProperty {
  kind: 'product CSS custom property' | 'CSS custom property' | 'product CSS property pattern';
  name: string;
  position?: number;
  expandedPrefix?: string;
}

/** Recover the complete property name when an editor inserts numeric indices into a CSS string. */
function indexedProperty(
  node: ts.StringLiteralLike | ts.TemplateLiteralToken,
  checker: ts.TypeChecker,
): string | undefined {
  const prefix = /(--[a-z][\w-]*-)$/.exec(node.text)?.[1];
  if (!prefix || !productCssPrefixes.some((name) => prefix.startsWith(name))) return undefined;
  let pattern = prefix;
  function appendIndex(expression: ts.Expression): boolean {
    let index = expression;
    if (
      ts.isCallExpression(expression) &&
      ts.isIdentifier(expression.expression) &&
      expression.expression.text === 'String'
    ) {
      if (expression.arguments.length !== 1 || !expression.arguments[0]) return false;
      const conversion = checker.getResolvedSignature(expression)?.declaration;
      if (
        !conversion ||
        !ts.isInterfaceDeclaration(conversion.parent) ||
        conversion.parent.name.text !== 'StringConstructor'
      )
        return false;
      index = expression.arguments[0];
    }
    const type = checker.getTypeAtLocation(index);
    const alternatives = type.isUnion() ? type.types : [type];
    if (
      !alternatives.some((item) => item.flags & ts.TypeFlags.NumberLike) ||
      !alternatives.every((item) => item.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.Null))
    )
      return false;
    pattern += alternatives.some((item) => item.flags & ts.TypeFlags.Null)
      ? '{number|null}'
      : '{number}';
    return true;
  }
  function appendText(text: string): boolean {
    const part = /^[\w-]*/.exec(text)?.[0] ?? '';
    pattern += part;
    return part.length === text.length;
  }
  if (ts.isTemplateHead(node) || ts.isTemplateMiddle(node)) {
    const template = ts.isTemplateHead(node) ? node.parent : node.parent.parent;
    if (!ts.isTemplateExpression(template)) return undefined;
    const start = ts.isTemplateHead(node)
      ? 0
      : template.templateSpans.findIndex((span) => span.literal === node) + 1;
    for (const span of template.templateSpans.slice(start)) {
      if (!appendIndex(span.expression)) return undefined;
      if (!appendText(span.literal.text)) break;
    }
  } else {
    let part: ts.Node = node;
    while (
      ts.isBinaryExpression(part.parent) &&
      part.parent.operatorToken.kind === ts.SyntaxKind.PlusToken
    ) {
      const next = part.parent;
      if (next.left === part) {
        if (ts.isStringLiteralLike(next.right)) {
          if (!appendText(next.right.text)) break;
        } else if (!appendIndex(next.right)) return undefined;
      }
      part = next;
    }
  }
  return pattern.includes('{number') ? pattern : undefined;
}

/** Expand a custom-property declaration or reference when the interpolated key is a finite string union. */
function finiteProperties(
  node: ts.StringLiteralLike | ts.TemplateLiteralToken,
  checker: ts.TypeChecker,
) {
  if (!ts.isTemplateHead(node) && !ts.isTemplateMiddle(node)) return;
  const template = ts.isTemplateHead(node) ? node.parent : node.parent.parent;
  if (!ts.isTemplateExpression(template)) return;
  const index = ts.isTemplateHead(node)
    ? 0
    : template.templateSpans.findIndex((span) => span.literal === node) + 1;
  const span = template.templateSpans[index];
  const prefix = /(--[a-z][\w-]*)$/.exec(node.text)?.[1];
  if (!span || !prefix) return;
  const suffix = /^([\w-]*)\s*(?=[:,)])/.exec(span.literal.text)?.[1];
  if (suffix === undefined) return;
  const type = checker.getTypeAtLocation(span.expression);
  const alternatives = type.isUnion() ? type.types : [type];
  if (
    !alternatives.every(
      (part): part is ts.StringLiteralType => part.isStringLiteral() && /^[\w-]+$/.test(part.value),
    )
  )
    return;
  return { prefix, names: alternatives.map((part) => prefix + part.value + suffix) };
}

/** Read CSS declarations, var references and whole-name literals at their original source positions. */
export function* literalStyleProperties(
  node: ts.StringLiteralLike | ts.TemplateLiteralToken,
  source: ts.SourceFile,
  checker: ts.TypeChecker,
): Iterable<StyleProperty> {
  const properties = new Set(
    Array.from(
      node.text.matchAll(/(?:var\(\s*|(?<![\w-])(?=--[\w-]+\s*:))(--[a-z][\w-]*)/gi),
      (match) => match[1],
    ).filter((name): name is string => name !== undefined),
  );
  if (/^--[a-z][\w-]*$/i.test(node.text)) properties.add(node.text);
  const kind = (name: string) =>
    productCssPrefixes.some((prefix) => name.startsWith(prefix))
      ? ('product CSS custom property' as const)
      : ('CSS custom property' as const);
  const finite = finiteProperties(node, checker);
  if (finite) {
    properties.delete(finite.prefix);
    const position = node.getStart(source) + node.getText(source).lastIndexOf(finite.prefix);
    for (const name of finite.names)
      yield { kind: kind(name), name, position, expandedPrefix: finite.prefix };
  }
  const pattern = indexedProperty(node, checker);
  if (pattern) {
    const prefix = pattern.split('{')[0] ?? '';
    properties.delete(prefix);
    yield {
      kind: 'product CSS property pattern',
      name: pattern,
      position: node.getStart(source) + node.getText(source).lastIndexOf(prefix),
    };
  }
  if (!properties.size) return;
  const located = new Set<string>();
  for (const match of node.getText(source).matchAll(/--[a-z][\w-]*/gi)) {
    const name = match[0];
    if (properties.has(name)) {
      located.add(name);
      yield { name, kind: kind(name), position: node.getStart(source) + match.index };
    }
  }
  for (const name of properties) if (!located.has(name)) yield { name, kind: kind(name) };
}

/** Preserve both source branches when TypeScript merges structurally identical object types. */
function* spreadTypes(checker: ts.TypeChecker, value: ts.Expression): Iterable<ts.Type> {
  if (ts.isParenthesizedExpression(value)) {
    yield* spreadTypes(checker, value.expression);
  } else if (ts.isConditionalExpression(value)) {
    yield* spreadTypes(checker, value.whenTrue);
    yield* spreadTypes(checker, value.whenFalse);
  } else {
    const type = checker.getTypeAtLocation(value);
    yield* type.isUnion() ? type.types : [type];
  }
}

/** The shared theme serializer emits --sc- followed by each property of its typed role map. */
export function* themeRoleProperties(
  checker: ts.TypeChecker,
  node: ts.ObjectLiteralExpression,
): Iterable<ts.Identifier | ts.StringLiteral> {
  const declaration = checker
    .getContextualType(node)
    ?.getSymbol()
    ?.declarations?.find(ts.isInterfaceDeclaration);
  if (
    declaration?.name.text !== 'ThemeTokens' ||
    !declaration
      .getSourceFile()
      .fileName.replaceAll('\\', '/')
      .endsWith('/appearance/ThemeTokens.ts')
  )
    return;
  for (const item of node.properties) {
    if (ts.isSpreadAssignment(item)) {
      for (const variant of spreadTypes(checker, item.expression)) {
        for (const property of checker.getPropertiesOfType(variant)) {
          for (const origin of property.declarations ?? []) {
            if (ts.isPropertyAssignment(origin) || ts.isShorthandPropertyAssignment(origin)) {
              if (ts.isIdentifier(origin.name) || ts.isStringLiteral(origin.name))
                yield origin.name;
            }
          }
        }
      }
    } else if (
      (ts.isPropertyAssignment(item) || ts.isShorthandPropertyAssignment(item)) &&
      (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name))
    ) {
      yield item.name;
    }
  }
}
