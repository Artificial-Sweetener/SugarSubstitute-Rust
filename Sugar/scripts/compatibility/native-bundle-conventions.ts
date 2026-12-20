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
/** Find duplicated native chunk signatures by reading their declarations in the renderer owners. */
import ts from 'typescript';

const owners: Record<string, Record<string, string>> = {
  'ComfyFrontendModuleGraph.ts': {
    ENTRY_PATTERN: 'active frontend entry URL',
    STATIC_IMPORT_PATTERN: 'linked frontend import',
    MODULE_ADDRESS: 'copied module source address',
    DYNAMIC_IMPORT: 'copied dynamic import',
    CHUNK_LITERAL: 'copied chunk URL',
    RELATIVE_JAVASCRIPT_REFERENCE_PATTERN: 'quoted relative JavaScript chunk',
    RELATIVE_MODULE_SPECIFIER_PATTERN: 'relative module import',
    RELATIVE_ASSET_URL_PATTERN: 'module-relative asset URL',
  },
  'ComfySettingsComponents.ts': {
    DEFINITIONS: 'Settings component declaration',
    PRIME_DEFINITIONS: 'PrimeVue Settings declaration',
  },
  'ComfyNativeWidgetRuntime.ts': {
    WIDGET_IMPORT: 'lazy widget import',
  },
  'ComfyRuntimeModuleLoader.ts': {
    NATIVE_NODE_COMPONENT_EXPORT: 'projected component export name',
    NODE_DATA_FUNCTION_EXPORT: 'retained node data export name',
  },
};

/** Recognize the reviewed values wherever they appear, including an inlined or renamed copy. */
export function nativeBundleConventions(
  program: ts.Program,
): (node: ts.Node) => string | undefined {
  const patterns = new Map<string, string>();
  const names = new Map<string, string>();
  for (const [name, declarations] of Object.entries(owners)) {
    const owner = program.getSourceFile('frontend/comfyui/ui/surface/' + name);
    if (!owner) continue;
    for (const statement of owner.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const binding of statement.declarationList.declarations) {
        const value = binding.initializer;
        if (!value || !ts.isIdentifier(binding.name)) continue;
        const convention = declarations[binding.name.text];
        if (!convention) continue;
        if (ts.isRegularExpressionLiteral(value)) patterns.set(value.text, convention);
        if (ts.isStringLiteralLike(value)) names.set(value.text, convention);
      }
    }
  }
  return (node) =>
    ts.isRegularExpressionLiteral(node)
      ? patterns.get(node.text)
      : ts.isStringLiteralLike(node)
        ? names.get(node.text)
        : undefined;
}
