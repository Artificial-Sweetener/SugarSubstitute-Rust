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
/** Locate editor wire members in the released JSON schema that generated their receiver type. */
import { existsSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  schemaDigest,
  type ReleasedContracts,
} from '../../tests/editor_integrations/support/ProtocolEvolution.js';

interface Schema {
  $id: string;
  $defs: Record<string, { properties?: Record<string, unknown> }>;
}

const contracts = 'integrations/contracts';
const schemas = new Map<string, Schema | null>();

function releasedSchema(filename: string): Schema | null {
  const cached = schemas.get(filename);
  if (cached !== undefined) return cached;
  const registry = contracts + '/released.json';
  let schema: Schema | null = null;
  if (existsSync(registry) && existsSync(contracts + '/' + filename)) {
    const releases = JSON.parse(readFileSync(registry, 'utf8')) as ReleasedContracts;
    const registered = releases.schemas.find((entry) => entry.file === filename);
    const text = readFileSync(contracts + '/' + filename, 'utf8');
    if (registered && registered.sha256 === schemaDigest(text)) {
      const parsed = JSON.parse(text) as Schema;
      if (parsed.$id === registered.id) schema = parsed;
    }
  }
  schemas.set(filename, schema);
  return schema;
}

/** A cast can give a Comfy object the field names of a released wire type. */
function hasAssertedReceiver(checker: ts.TypeChecker, receiver: ts.Expression): boolean {
  const seen = new Set<ts.Node>();
  let value: ts.Expression | undefined = receiver;
  while (value && !seen.has(value)) {
    seen.add(value);
    if (ts.isAsExpression(value) || ts.isTypeAssertionExpression(value)) return true;
    if (
      ts.isParenthesizedExpression(value) ||
      ts.isNonNullExpression(value) ||
      ts.isPropertyAccessExpression(value) ||
      ts.isElementAccessExpression(value) ||
      ts.isAwaitExpression(value)
    ) {
      value = value.expression;
    } else if (ts.isIdentifier(value)) {
      const declaration: ts.Declaration | undefined =
        checker.getSymbolAtLocation(value)?.valueDeclaration;
      if (!declaration || !ts.isVariableDeclaration(declaration)) return false;
      if (!(declaration.parent.flags & ts.NodeFlags.Const)) return true;
      value = declaration.initializer;
    } else return false;
  }
  return false;
}

/** Require the exact generated declaration, the released schema digest, and its named data field. */
export function releasedEditorField(
  path: string,
  declaration: ts.Declaration,
  checker: ts.TypeChecker,
  receiver: ts.Expression,
): string | undefined {
  if (
    !/^integrations\/contracts\/\w+Protocol\.generated\.ts$/.test(path) ||
    !ts.isPropertySignature(declaration) ||
    !ts.isIdentifier(declaration.name)
  )
    return;
  const type = declaration.parent;
  if (
    !ts.isTypeLiteralNode(type) ||
    !ts.isTypeAliasDeclaration(type.parent) ||
    type.parent.type !== type
  )
    return;
  const header = declaration
    .getSourceFile()
    .text.match(/\/\*\* Generated from ([a-z0-9-]+\.schema\.json) by scripts\/integrations\//);
  const filename = header?.[1];
  if (!filename) return;
  const name = type.parent.name.text;
  const key = declaration.name.text;
  const properties = releasedSchema(filename)?.$defs?.[name]?.properties;
  if (properties && Object.hasOwn(properties, key) && !hasAssertedReceiver(checker, receiver))
    return contracts + '/' + filename + '#/$defs/' + name + '/properties/' + key;
}
