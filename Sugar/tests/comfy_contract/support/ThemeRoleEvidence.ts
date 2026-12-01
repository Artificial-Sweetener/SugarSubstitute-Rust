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
/** Retain matching installed CSS declarations when a computed native-card role diverges. */
import { readFile, writeFile } from 'node:fs/promises';
import type { Locator, TestInfo } from '@playwright/test';

/** Compare the observed values with the portable original and capture the CSS available at failure time. */
export async function recordThemeDivergence(
  card: Locator,
  info: TestInfo,
  style: string,
  phase: 'mounted' | 'remounted',
  measured: Record<string, string>,
): Promise<void> {
  let expected: Record<string, string>;
  try {
    expected = JSON.parse(await readFile(info.snapshotPath(style + '-native-theme.json'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw error;
  }
  const changed = Object.keys({ ...expected, ...measured }).filter(
    (name) => expected[name] !== measured[name],
  );
  if (!changed.length) return;
  const evidence = await card.evaluate(observeThemeDeclarations, changed);
  const file = info.outputPath('theme-role-evidence-' + phase + '.json');
  const values = Object.fromEntries(changed.map((name) => [name, measured[name] ?? null]));
  await writeFile(file, JSON.stringify({ style, phase, values, ...evidence }));
  await info.attach('theme-role-evidence-' + phase, {
    path: file,
    contentType: 'application/json',
  });
}

/** Inspect applicable styles and follow declared custom-property inputs and fallbacks on the mounted card. */
export function observeThemeDeclarations(element: Element, names: string[]) {
  const ancestry: Element[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) ancestry.push(node);
  const declarations: Record<
    string,
    {
      sheet: string;
      rule: string;
      selector: string;
      matches: number[];
      value: string;
      priority: string;
      conditions: string[];
    }[]
  > = {};
  const unreadableSheets: string[] = [];
  type SourceRule = Omit<(typeof declarations)[string][number], 'value' | 'priority'>;
  const matches: { style: CSSStyleDeclaration; source: SourceRule }[] = [];
  function collect(
    style: CSSStyleDeclaration,
    sheet: string,
    rule: string,
    selector: string,
    indices: number[],
    conditions: string[],
  ) {
    matches.push({ style, source: { sheet, rule, selector, matches: indices, conditions } });
  }
  function rules(list: CSSRuleList, sheet: string, prefix: string, conditions: string[]) {
    Array.from(list).forEach((rule, index) => {
      const address = prefix ? prefix + '.' + index : String(index);
      if (rule instanceof CSSStyleRule) {
        if (Array.from(rule.style).some((name) => name.startsWith('--'))) {
          const matches = ancestry.flatMap((node, i) =>
            node.matches(rule.selectorText) ? [i] : [],
          );
          if (matches.length)
            collect(rule.style, sheet, address, rule.selectorText, matches, conditions);
        }
      }
      if (rule instanceof CSSMediaRule && !matchMedia(rule.conditionText).matches) return;
      if (rule instanceof CSSSupportsRule && !CSS.supports(rule.conditionText)) return;
      if ('cssRules' in rule && rule.cssRules instanceof CSSRuleList && rule.cssRules.length) {
        rules(rule.cssRules, sheet, address, [
          ...conditions,
          rule.cssText.split('{', 1)[0]!.trim(),
        ]);
      }
      if (
        rule instanceof CSSImportRule &&
        rule.styleSheet &&
        (!rule.media.length || matchMedia(rule.media.mediaText).matches)
      ) {
        scan(rule.styleSheet, sheet + ' @import ' + address, conditions);
      }
    });
  }
  function scan(sheet: CSSStyleSheet, fallback: string, conditions: string[]) {
    if (sheet.disabled || (sheet.media.length && !matchMedia(sheet.media.mediaText).matches))
      return;
    const node = sheet.ownerNode;
    const source = sheet.href
      ? new URL(sheet.href, location.href).pathname
      : node instanceof Element && node.id
        ? '#' + node.id
        : fallback;
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'SecurityError') throw error;
      unreadableSheets.push(source);
      return;
    }
    rules(list, source, '', conditions);
  }
  const doc = element.ownerDocument;
  Array.from(doc.styleSheets).forEach((sheet, i) =>
    scan(sheet, 'document.styleSheets[' + i + ']', []),
  );
  doc.adoptedStyleSheets.forEach((sheet, i) =>
    scan(sheet, 'document.adoptedStyleSheets[' + i + ']', []),
  );
  ancestry.forEach((node, index) => {
    if (node instanceof HTMLElement || node instanceof SVGElement)
      collect(node.style, 'style attribute', '', '', [index], []);
  });
  // Resolve references after collecting rules so that forward declarations and fallback chains are visible.
  const inputs: Record<string, string[]> = {};
  const computed: Record<string, string> = {};
  const cardStyle = getComputedStyle(element);
  const pending = new Set(names);
  for (const name of pending) {
    const children = new Set<string>();
    for (const { style, source } of matches) {
      const value = style.getPropertyValue(name).trim();
      if (!value) continue;
      (declarations[name] ??= []).push({
        ...source,
        value,
        priority: style.getPropertyPriority(name),
      });
      for (const match of value.matchAll(/(?:^|[^\w-])var\(\s*(--[\w-]+)/gi)) {
        if (match[1]) children.add(match[1]);
      }
    }
    inputs[name] = [...children].sort();
    computed[name] = cardStyle.getPropertyValue(name).trim();
    for (const child of children) pending.add(child);
  }
  return {
    ancestors: ancestry.map((node) => ({
      tag: node.localName,
      id: node.id,
      testId: node.getAttribute('data-testid'),
    })),
    declarations,
    inputs,
    computed,
    unreadableSheets,
  };
}
