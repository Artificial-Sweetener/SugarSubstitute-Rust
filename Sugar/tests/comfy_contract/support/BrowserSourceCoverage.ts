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
import { moduleMarkers } from '../../../scripts/compatibility/bundle-module-markers.js';
import sourceScope from './source-scope.json' with { type: 'json' };

interface MeasuredScript {
  url: string;
  source?: string;
  functions: readonly {
    functionName: string;
    ranges: readonly { startOffset: number; endOffset: number; count: number }[];
  }[];
}

interface SourceSection {
  offset: number;
  owner: string | null;
}

const authored = new Set(sourceScope);
const assets = new Map<string, { text: string; sections: SourceSection[] }>();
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
      for (const { name, offset } of moduleMarkers(text, statement))
        sections.push({ offset, owner: authored.has(name) ? name : null });
    }
  }
  assets.set(asset, { text, sections });
  return sections;
}

/** Resolve the active module at V8's UTF-16 offset without attributing bundle helpers to the entry point. */
function activeSection(sections: SourceSection[], offset: number): SourceSection | null {
  let low = 0,
    high = sections.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (sections[middle]!.offset <= offset) low = middle + 1;
    else high = middle;
  }
  return sections[low - 1] ?? null;
}

/** Attribute each executed SugarCubes function to its authored module and that module's start. */
function* executedFunctions(
  scripts: readonly MeasuredScript[],
  anonymous = false,
): Generator<{ owner: string; start: number; fn: MeasuredScript['functions'][number] }> {
  for (const script of scripts) {
    if (!URL.canParse(script.url)) continue;
    const file = new URL(script.url).pathname.split('/extensions/SugarCubes/')[1];
    if (!file?.endsWith('.js') || file.startsWith('third_party/')) continue;
    const executed = script.functions.filter(
      (fn) => (anonymous || fn.functionName) && fn.ranges[0]?.count,
    );
    if (!executed.length) continue;
    if (typeof script.source !== 'string')
      throw new Error(
        `Cannot attribute executed SugarCubes browser asset without its installed source: ${file}`,
      );
    const sections = installedSections(file, script.source);
    const standalone = 'frontend/' + file.slice(0, -3) + '.ts';
    for (const fn of executed) {
      const section = sections.length
        ? activeSection(sections, fn.ranges[0]!.startOffset)
        : authored.has(standalone)
          ? { offset: 0, owner: standalone }
          : null;
      if (section?.owner) yield { owner: section.owner, start: section.offset, fn };
    }
  }
}

/** Combine calls across shared chunks and cache-busted loads without counting third-party functions as product code. */
export function measuredBrowserSources(
  scripts: readonly MeasuredScript[],
): Record<string, string[]> {
  const calls = new Map<string, Set<string>>();
  for (const { owner, fn } of executedFunctions(scripts)) {
    const names = calls.get(owner) ?? new Set<string>();
    names.add(fn.functionName);
    calls.set(owner, names);
  }
  return Object.fromEntries([...calls].map(([owner, names]) => [owner, [...names].sort()]));
}

/**
 * Record the code path each authored module took: its executed functions and, inside each, the
 * blocks V8 saw skipped.
 *
 * Offsets are relative to the module's own section, so two hosts running the same build take the
 * same path through a module exactly when their records are equal. Anonymous functions count too,
 * because host forms are often chosen inside callbacks.
 */
export function measuredBrowserPaths(
  scripts: readonly MeasuredScript[],
): Record<string, Record<string, string[]>> {
  const paths = new Map<string, Map<string, Set<string>>>();
  for (const { owner, start, fn } of executedFunctions(scripts, true)) {
    const [whole, ...blocks] = fn.ranges;
    const key = `${whole!.startOffset - start}-${whole!.endOffset - start}`;
    const functions = paths.get(owner) ?? new Map<string, Set<string>>();
    const skipped = new Set(
      blocks
        .filter((block) => !block.count)
        .map((block) => `${block.startOffset - start}-${block.endOffset - start}`),
    );
    // A block that ran in any load of the same module (a cache-busted reload) was not skipped.
    const before = functions.get(key);
    functions.set(key, before ? new Set([...before].filter((b) => skipped.has(b))) : skipped);
    paths.set(owner, functions);
  }
  return Object.fromEntries(
    [...paths].map(([owner, functions]) => [
      owner,
      Object.fromEntries([...functions].map(([key, skipped]) => [key, [...skipped].sort()])),
    ]),
  );
}
