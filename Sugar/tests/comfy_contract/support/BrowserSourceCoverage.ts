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
/** Attribute executed Chromium functions to the authored modules included in each installed browser asset. */
import { URL } from 'node:url';
import ts from 'typescript';
import sourceScope from './source-scope.json' with { type: 'json' };

interface MeasuredScript {
  url: string;
  source?: string;
  functions: readonly {
    functionName: string;
    ranges: readonly { startOffset: number; count: number }[];
  }[];
}

interface SourceSection {
  offset: number;
  owner: string | null;
}

const authored = new Set(sourceScope);
const assets = new Map<string, { text: string; sections: SourceSection[] }>();
const moduleComment =
  /^\/\/ ((?:frontend|integrations|node_modules|\.\.?\/)[^\r\n]*\.[a-z\d]+)\s*$/i;

/** Read esbuild's module boundaries from actual statement trivia, including repeated source sections. */
function installedSections(asset: string, text: string): SourceSection[] {
  const previous = assets.get(asset);
  if (previous?.text === text) return previous.sections;
  const sections: SourceSection[] = [];
  if (/^\/\/ (?:frontend|integrations|node_modules|\.\.?\/)/m.test(text)) {
    const script = ts.createSourceFile(
      asset,
      text,
      ts.ScriptTarget.Latest,
      false,
      ts.ScriptKind.JS,
    );
    for (const statement of script.statements) {
      ts.forEachLeadingCommentRange(text, statement.pos, (start, end, kind) => {
        if (kind !== ts.SyntaxKind.SingleLineCommentTrivia) return;
        const name = moduleComment.exec(text.slice(start, end))?.[1];
        if (name) sections.push({ offset: start, owner: authored.has(name) ? name : null });
      });
    }
  }
  assets.set(asset, { text, sections });
  return sections;
}

/** Resolve the active module at V8's UTF-16 offset without attributing bundle helpers to the entry point. */
function activeSource(sections: SourceSection[], offset: number): string | null {
  let low = 0,
    high = sections.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sections[middle]!.offset <= offset) low = middle + 1;
    else high = middle;
  }
  return sections[low - 1]?.owner ?? null;
}

/** Combine calls across shared chunks and cache-busted loads without counting third-party functions as product code. */
export function measuredBrowserSources(
  scripts: readonly MeasuredScript[],
): Record<string, string[]> {
  const calls = new Map<string, Set<string>>();
  for (const script of scripts) {
    if (!URL.canParse(script.url)) continue;
    const file = new URL(script.url).pathname.split('/extensions/SugarCubes/')[1];
    if (!file?.endsWith('.js') || file.startsWith('third_party/')) continue;
    const executed = script.functions.filter((fn) => fn.functionName && fn.ranges[0]?.count);
    if (!executed.length) continue;
    if (typeof script.source !== 'string')
      throw new Error(
        `Cannot attribute executed SugarCubes browser asset without its installed source: ${file}`,
      );
    const sections = installedSections(file, script.source);
    const standalone = 'frontend/' + file.slice(0, -3) + '.ts';
    for (const fn of executed) {
      const owner = sections.length
        ? activeSource(sections, fn.ranges[0]!.startOffset)
        : authored.has(standalone)
          ? standalone
          : null;
      if (!owner) continue;
      const names = calls.get(owner) ?? new Set<string>();
      names.add(fn.functionName);
      calls.set(owner, names);
    }
  }
  return Object.fromEntries([...calls].map(([owner, names]) => [owner, [...names].sort()]));
}
