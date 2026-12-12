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
/** Generate backend bindings through the common contract compiler. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { contractBindings } from './ContractBindings.js';
import { rustContractBindings } from './RustContractBindings.js';

/** Compile TypeScript types, guards and Rust decoders from the one backend schema. */
export async function backendBindings(
  schemaText: string,
  version: 1 | 2 = 1,
): Promise<Readonly<Record<string, string>>> {
  const name = version === 1 ? 'Backend' : 'BackendControls';
  const source = version === 1 ? 'backend.schema.json' : 'backend-v2.schema.json';
  const typescript = await contractBindings(schemaText, {
    union: version === 1 ? 'BackendMessage' : 'BackendCommands',
    schema: source,
    generator: 'scripts/integrations/generate-backend-contract.ts',
    types: 'integrations/contracts/' + name + 'Protocol.generated.ts',
    validation: 'integrations/shared/' + name + 'Validation.generated.ts',
    importPath: '../contracts/' + name + 'Protocol.generated.js',
    description:
      version === 1 ? 'every version-one backend message' : 'every version-two backend command',
  });
  const schema = JSON.parse(schemaText) as { $defs: Record<string, unknown> };
  return {
    ...typescript,
    ['integrations/contracts/' + name + 'Protocol.generated.rs']: rustContractBindings(
      schema.$defs,
      schemaText,
      {
        schema: source,
        generator: 'scripts/integrations/generate-backend-contract.ts',
        prefix: 'Backend',
      },
    ),
  };
}

/** Generate or check bindings without modifying application or host state. */
async function main(): Promise<void> {
  const root = path.resolve(import.meta.dirname, '../..');
  const sources = {
    ...(await backendBindings(
      readFileSync(path.join(root, 'integrations/contracts/backend.schema.json'), 'utf8'),
    )),
    ...(await backendBindings(
      readFileSync(path.join(root, 'integrations/contracts/backend-v2.schema.json'), 'utf8'),
      2,
    )),
  };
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
