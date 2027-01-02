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

/** Decode only the runtime settings used by generation and About. */
import { isRecord } from '../types/common.js';

interface ComfySystemStats {
  readonly version: string | null;
  readonly concurrentWorkflows: number | null;
}

/** Read the current server at submission time since a page can outlive its backend. */
export async function comfySystemStats(
  read: (path: string) => Promise<unknown>,
): Promise<ComfySystemStats> {
  const stats = await read('/system_stats');
  const system = isRecord(stats) && isRecord(stats.system) ? stats.system : null;
  return {
    version: typeof system?.comfyui_version === 'string' ? system.comfyui_version : null,
    concurrentWorkflows: concurrency(system?.argv),
  };
}

/** ComfyUI runs one workflow by default. Both command-line forms accept positive integers. */
function concurrency(argv: unknown): number | null {
  if (!Array.isArray(argv) || !argv.length || !argv.every((arg) => typeof arg === 'string'))
    return null;
  const flag = '--max-concurrent-workflows';
  let result = 1;
  for (const [i, arg] of (argv as string[]).entries()) {
    if (arg === '--') break;
    // argparse also accepts unambiguous prefixes of the long option.
    const name = arg.split('=', 1)[0] ?? '';
    if (!name.startsWith('--max-c') || !flag.startsWith(name)) continue;
    const raw = arg === name ? argv[i + 1] : arg.slice(name.length + 1);
    if (typeof raw !== 'string' || !/^\+?\d+$/u.test(raw)) return null;
    result = Number(raw);
    if (!Number.isSafeInteger(result) || result < 1) return null;
  }
  return result;
}

/** A group must not start when the server could execute its scenes simultaneously. */
export async function requireSerialComfyQueue(
  read: (path: string) => Promise<unknown>,
): Promise<void> {
  const stats = await comfySystemStats(read);
  if (stats.concurrentWorkflows === null)
    throw new Error(
      'Could not verify ComfyUI’s workflow concurrency. Check the server connection.',
    );
  if (stats.concurrentWorkflows > 1)
    throw new Error(
      'Scene order requires one workflow at a time. Start ComfyUI with --max-concurrent-workflows 1.',
    );
}
