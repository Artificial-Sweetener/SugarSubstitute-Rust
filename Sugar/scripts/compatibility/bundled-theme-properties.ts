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
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { moduleMarkers } from './bundle-module-markers.js';

type LockPackages = Record<string, { version?: string }>;

interface BundledUse {
  asset: string;
  line: number;
  column: number;
  module: string;
  version: string;
  use: 'declaration' | 'reference';
}

/** Match literal CSS in an SDK's emitted JS to its exact deployed location and locked package. */
export function bundledThemeProperties(
  asset: string,
  text: string,
  names: ReadonlySet<string>,
  packages: LockPackages,
): Record<string, BundledUse[]> {
  const script = ts.createSourceFile(asset, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  const properties: Record<string, BundledUse[]> = {};
  let module = '';
  let packagePath = '';
  function visit(node: ts.Node): void {
    if (
      ts.isStringLiteralLike(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateTail(node)
    ) {
      const start = node.getStart(script) + 1;
      const raw = node.getText(script).slice(1, -1);
      // Skip CSS comments and quoted CSS content while preserving offsets in the emitted asset.
      const tokens =
        /\/\*[\s\S]*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:^|[;{])\s*(--[\w-]+)\s*:|(?<![\w-])var\(\s*(--[\w-]+)(?=\s*[,)])/gi;
      for (const match of raw.matchAll(tokens)) {
        const name = match[1] ?? match[2];
        if (!name || !names.has(name)) continue;
        const version = packages[packagePath]?.version;
        if (!version) throw new Error('Missing package-lock version for bundled module ' + module);
        const { line, character } = script.getLineAndCharacterOfPosition(
          start + match.index + match[0].indexOf(name),
        );
        (properties[name] ??= []).push({
          asset,
          line: line + 1,
          column: character + 1,
          module,
          version,
          use: match[1] ? 'declaration' : 'reference',
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const statement of script.statements) {
    for (const marker of moduleMarkers(text, statement)) {
      module = marker.name;
      packagePath =
        /^(node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+)\//.exec(module)?.[1] ?? '';
    }
    if (packagePath) visit(statement);
  }
  return properties;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const names = new Set<string>(JSON.parse(readFileSync(0, 'utf8')));
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8')) as {
    packages: LockPackages;
  };
  const index: Record<string, BundledUse[]> = {};
  for (const runtime of ['FluentThemeRuntime', 'SpectrumThemeRuntime']) {
    const asset = 'web/comfyui/ui/surface/appearance/' + runtime + '.js';
    for (const [name, uses] of Object.entries(
      bundledThemeProperties(asset, readFileSync(asset, 'utf8'), names, packages),
    ))
      (index[name] ??= []).push(...uses);
  }
  process.stdout.write(JSON.stringify(index));
}
