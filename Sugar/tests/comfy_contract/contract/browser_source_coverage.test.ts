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
/** Attribute executed functions on either side of actual bundle boundaries. */
import { readFileSync } from 'node:fs';
import { bundledThemeProperties } from '../../../scripts/compatibility/bundled-theme-properties.js';
import { measuredBrowserPaths, measuredBrowserSources } from '../support/BrowserSourceCoverage.js';

const entry = 'frontend/comfyui/ui/prompt_editor/runtime/SugarPromptRuntime.ts';
const recipe = 'frontend/sugarprompt/editor/src/reorder-native-recipe.ts';
const url =
  'http://host/extensions/SugarCubes/comfyui/ui/prompt_editor/runtime/SugarPromptRuntime.js';

/** Reproduce Chromium's UTF-16 offsets into the installed script body. */
function capture(source: string, names: string[], asset = url) {
  return {
    url: asset,
    source,
    functions: names.map((name) => {
      const offset = source.indexOf('function ' + name + '(');
      expect(offset).toBeGreaterThanOrEqual(0);
      return {
        functionName: name,
        ranges: [{ count: 1, startOffset: offset, endOffset: offset + name.length }],
      };
    }),
  };
}

test('shared chunks, vendor sections, duplicate loads and UTF-16 offsets retain authored source identity', () => {
  const source = [
    'function esbuildHelper() {}',
    '// ' + recipe,
    'const text = `🌊',
    '// ' + entry,
    '`;',
    'function first() {}',
    '// node_modules/vendor/dist/index.js',
    'function vendor() {}',
    '// ' + entry,
    'function mount() {}',
    '// ' + recipe,
    'function last() {}',
  ].join('\n');
  const shared = url.replace('SugarPromptRuntime.js', 'chunk-ABC.js?hash=one');
  expect(
    measuredBrowserSources([
      capture(source, ['esbuildHelper', 'first', 'vendor', 'mount'], shared),
      capture(source, ['first', 'last'], shared.replace('one', 'two')),
    ]),
  ).toEqual({ [recipe]: ['first', 'last'], [entry]: ['mount'] });
});

test('a standalone installed script maps to its authored counterpart and unmapped generated assets stay outside it', () => {
  const source = 'function mount() {}';
  expect(
    measuredBrowserSources([
      capture(source, ['mount'], url + '?cache=2'),
      capture(source, ['mount'], url.replace('SugarPromptRuntime.js', 'chunk-unknown.js')),
      capture(
        source,
        ['mount'],
        url.replace('/comfyui/ui/prompt_editor/runtime/', '/third_party/'),
      ),
    ]),
  ).toEqual({ [entry]: ['mount'] });
  expect(() =>
    measuredBrowserSources([
      {
        url,
        functions: [
          { functionName: 'mount', ranges: [{ startOffset: 0, endOffset: 1, count: 1 }] },
        ],
      },
    ]),
  ).toThrow('without its installed source');
});

test('the shipped SugarPrompt bundle maps a live recipe function to its authored editor file', () => {
  const source = readFileSync('web/comfyui/ui/prompt_editor/runtime/SugarPromptRuntime.js', 'utf8');
  const marker = source.indexOf('// ' + recipe + '\n');
  expect(marker).toBeGreaterThan(0);
  const declaration = /function ([$\w]+)\(/.exec(source.slice(marker));
  if (!declaration) throw new Error('The bundled recipe has no named function');
  const name = declaration[1]!;
  expect(
    measuredBrowserSources([
      {
        url,
        source,
        functions: [
          {
            functionName: name,
            ranges: [
              {
                count: 1,
                startOffset: marker + declaration.index,
                endOffset: marker + declaration.index + 1,
              },
            ],
          },
        ],
      },
    ]),
  ).toEqual({ [recipe]: [name] });
});

test('a module records the same path wherever its bundle places it, and a block run by any load counts as taken', () => {
  const module = [
    '// ' + entry,
    'function choose(store) { if (store) { useStore(); } else { useLegacy(); } }',
  ].join('\n');
  const body = module.indexOf('function choose');
  const storeBranch = module.indexOf('{ useStore');
  const legacyBranch = module.indexOf('{ useLegacy');
  const run = (prefix: string, skipped: number[]) => {
    const source = prefix + module;
    const shift = prefix.length;
    return {
      url: url.replace('SugarPromptRuntime.js', 'chunk-' + prefix.length + '.js'),
      source,
      functions: [
        {
          functionName: '',
          ranges: [
            { count: 1, startOffset: shift + body, endOffset: source.length },
            ...[storeBranch, legacyBranch].map((offset) => ({
              count: skipped.includes(offset) ? 0 : 1,
              startOffset: shift + offset,
              endOffset: shift + offset + 13,
            })),
          ],
        },
      ],
    };
  };
  const storeForm = measuredBrowserPaths([run('', [legacyBranch])]);
  const [key, skipped] = Object.entries(storeForm[entry] ?? {})[0] ?? [];
  expect(Object.keys(storeForm)).toEqual([entry]);
  expect(skipped).toHaveLength(1);
  expect(measuredBrowserPaths([run('function vendorPrelude() {}\n', [legacyBranch])])).toEqual(
    storeForm,
  );
  expect(measuredBrowserPaths([run('', [storeBranch])])).not.toEqual(storeForm);
  expect(
    measuredBrowserPaths([run('', [legacyBranch]), run('x;\n', [storeBranch])])[entry],
  ).toEqual({ [key!]: [] });
});

test('bundled CSS sites keep the deployed column, package version and literal declaration or reference', () => {
  const module = 'node_modules/@vendor/outer/node_modules/tokens/dark.js';
  const source = [
    '// ' + module,
    "const sdk = css`:host{--color:var(--fallback);content:'var(--quoted)';/* var(--comment) */}`;",
    '// frontend/comfyui/ui/Owned.ts',
    "const authored = 'var(--local)';",
    'const imitation = `',
    '// node_modules/unrelated/style.js',
    'var(--unrelated)`;',
  ].join('\n');
  const index = bundledThemeProperties(
    'web/runtime.js',
    source,
    new Set(['--color', '--fallback', '--quoted', '--comment', '--local', '--unrelated']),
    { 'node_modules/@vendor/outer/node_modules/tokens': { version: '1.2.3' } },
  );
  expect(Object.keys(index).sort()).toEqual(['--color', '--fallback']);
  for (const [name, use] of [
    ['--color', 'declaration'],
    ['--fallback', 'reference'],
  ] as const) {
    expect(index[name]).toEqual([
      {
        asset: 'web/runtime.js',
        line: 2,
        column: source.split('\n')[1]!.indexOf(name) + 1,
        module,
        version: '1.2.3',
        use,
      },
    ]);
  }
});
