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
 * Observe each module that binds an owner of reviewed host contact at run time: a static
 * import, a re-export (which hands the owner on to whoever imports the barrel) or a dynamic
 * import. An import that brings in only types binds nothing at run time and is not observed.
 */
import path from 'node:path';
import ts from 'typescript';

/** The authored owner modules, as cwd-relative paths, from `SUGARCUBES_OWNER_MODULES`. */
const owners = new Set<string>(
  JSON.parse(process.env.SUGARCUBES_OWNER_MODULES ?? '[]') as string[],
);

function ownerModule(from: ts.SourceFile, specifier: ts.Expression): string | undefined {
  if (!ts.isStringLiteralLike(specifier) || !specifier.text.startsWith('.')) return undefined;
  const target = path
    .relative(process.cwd(), path.resolve(path.dirname(from.fileName), specifier.text))
    .replaceAll('\\', '/')
    .replace(/\.js$/, '.ts');
  return owners.has(target) ? target : undefined;
}

function relative(fileName: string): string {
  return path.relative(process.cwd(), fileName).replaceAll('\\', '/');
}

/** The first owner module a value binding passes through, following re-exports one at a time. */
function boundOwner(checker: ts.TypeChecker, name: ts.Identifier): string | undefined {
  const symbol = checker.getSymbolAtLocation(name);
  if (!symbol) return undefined;
  const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  if ((target.flags & ts.SymbolFlags.Value) === 0) return undefined;
  const seen = new Set<ts.Symbol>();
  const first =
    symbol.flags & ts.SymbolFlags.Alias ? checker.getImmediateAliasedSymbol(symbol) : symbol;
  for (let step: ts.Symbol | undefined = first; step && !seen.has(step); ) {
    seen.add(step);
    for (const declaration of step.declarations ?? []) {
      const file = relative(declaration.getSourceFile().fileName);
      if (owners.has(file)) return file;
    }
    step = step.flags & ts.SymbolFlags.Alias ? checker.getImmediateAliasedSymbol(step) : undefined;
  }
  return undefined;
}
/** Each owner an import binds at run time, whichever module it names. */
function importedOwners(checker: ts.TypeChecker, node: ts.ImportDeclaration): string[] {
  const clause = node.importClause;
  if (!clause) {
    const direct = ownerModule(node.getSourceFile(), node.moduleSpecifier);
    return direct ? [direct] : [];
  }
  if (clause.isTypeOnly) return [];
  const names: ts.Identifier[] = clause.name ? [clause.name] : [];
  const bindings = clause.namedBindings;
  if (bindings && ts.isNamedImports(bindings))
    names.push(...bindings.elements.filter((e) => !e.isTypeOnly).map((e) => e.name));
  const found = new Set(names.map((name) => boundOwner(checker, name)));
  if (bindings && ts.isNamespaceImport(bindings)) {
    const module = checker.getSymbolAtLocation(node.moduleSpecifier);
    for (const exported of module ? checker.getExportsOfModule(module) : [])
      for (const declaration of exported.declarations ?? []) {
        const name = ts.getNameOfDeclaration(declaration);
        if (name && ts.isIdentifier(name)) found.add(boundOwner(checker, name));
      }
  }
  return [...found].filter((owner): owner is string => owner !== undefined);
}

/** Name each owner module this node binds at run time. */
export function ownerImports(checker: ts.TypeChecker, node: ts.Node): string[] {
  if (owners.size === 0) return [];
  const file = node.getSourceFile();
  if (ts.isImportDeclaration(node)) return importedOwners(checker, node);
  let direct: string | undefined;
  if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly)
    direct = ownerModule(file, node.moduleSpecifier);
  else if (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    node.arguments[0]
  )
    direct = ownerModule(file, node.arguments[0]);
  return direct ? [direct] : [];
}
