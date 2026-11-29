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

interface StyleProperty {
  kind: 'product CSS custom property' | 'CSS custom property';
  name: string;
  position?: number;
}

/** Read CSS declarations, var references and whole-name literals at their original source positions. */
export function* literalStyleProperties(
  node: ts.StringLiteralLike | ts.TemplateLiteralToken,
  source: ts.SourceFile,
): Iterable<StyleProperty> {
  const properties = new Set(
    Array.from(
      node.text.matchAll(/(?:var\(\s*|(?<![\w-])(?=--[\w-]+\s*:))(--[a-z][\w-]*)/gi),
      (match) => match[1],
    ).filter((name): name is string => name !== undefined),
  );
  if (/^--[a-z][\w-]*$/i.test(node.text)) properties.add(node.text);
  if (!properties.size) return;
  const kind = (name: string) =>
    name.startsWith('--sc-') || name.startsWith('--sugarcubes-')
      ? ('product CSS custom property' as const)
      : ('CSS custom property' as const);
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
