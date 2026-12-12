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
/** Generate memory budget bindings through the common contract compiler. */
import { format } from 'prettier';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { contractBindings } from './ContractBindings.js';
import { rustContractBindings } from './RustContractBindings.js';

/** Compile TypeScript types, guards and Rust decoders from the one memory schema. */
export async function memoryBindings(
  schemaText: string,
): Promise<Readonly<Record<string, string>>> {
  const typescript = await contractBindings(schemaText, {
    union: 'MemoryMessage',
    schema: 'memory.schema.json',
    generator: 'scripts/integrations/generate-memory-contract.ts',
    types: 'integrations/contracts/MemoryProtocol.generated.ts',
    validation: 'integrations/shared/MemoryValidation.generated.ts',
    importPath: '../contracts/MemoryProtocol.generated.js',
    description: 'every version-one memory budget message',
  });
  const schema = JSON.parse(schemaText) as { $defs: Record<string, unknown> };
  const preference = schema.$defs.MemoryPreference as {
    oneOf: { properties: { percent?: { minimum: number; maximum: number } } }[];
  };
  const bounds = preference.oneOf.find((variant) => variant.properties.percent)?.properties.percent;
  if (!bounds) throw new Error('Missing memory share bounds.');
  // Publish the startup policy with the memory contract. Physical RAM and the effective
  // ceiling are per-machine fields on the host allowance.
  const policy = {
    defaultShare: 25,
    defaultFixedGiB: 8,
    minFixedGiB: 1,
    minShare: bounds.minimum,
    maxShare: bounds.maximum,
  };
  const gibBytes = (gib: number) => (gib * 1024 ** 3).toLocaleString('en-US').replaceAll(',', '_');
  const types = 'integrations/contracts/MemoryProtocol.generated.ts';
  const protocol = typescript[types];
  if (!protocol) throw new Error('Missing memory protocol types.');
  return {
    ...typescript,
    [types]: await format(
      protocol +
        '\n/** Application startup defaults and editable bounds. */\nexport const MEMORY_POLICY = ' +
        JSON.stringify(policy, null, 2) +
        ' as const;\n',
      { parser: 'typescript', singleQuote: true, printWidth: 100 },
    ),
    'integrations/contracts/MemoryProtocol.generated.rs':
      rustContractBindings(schema.$defs, schemaText, {
        schema: 'memory.schema.json',
        generator: 'scripts/integrations/generate-memory-contract.ts',
        prefix: 'Memory',
      }) +
      `
/// Startup share of physical memory for the application.
pub const DEFAULT_SHARE_PERCENT: u8 = ${policy.defaultShare};
/// Default fixed memory ceiling in bytes.
pub const DEFAULT_FIXED_BYTES: u64 = ${gibBytes(policy.defaultFixedGiB)};
/// Minimum fixed memory ceiling, subject to the machine's available range.
pub const MINIMUM_FIXED_BYTES: u64 = ${gibBytes(policy.minFixedGiB)};
/// Memory shares accepted by the host protocol.
pub const SHARE_PERCENT_RANGE: std::ops::RangeInclusive<u8> = ${policy.minShare}..=${policy.maxShare};
`,
  };
}

/** Generate or check bindings without modifying application or host state. */
async function main(): Promise<void> {
  const root = path.resolve(import.meta.dirname, '../..');
  const sources = await memoryBindings(
    readFileSync(path.join(root, 'integrations/contracts/memory.schema.json'), 'utf8'),
  );
  for (const [relative, source] of Object.entries(sources)) {
    const file = path.join(root, relative);
    if (process.argv.includes('--check')) {
      if (readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== source)
        throw new Error(`Regenerate ${relative}.`);
    } else writeFileSync(file, source);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
