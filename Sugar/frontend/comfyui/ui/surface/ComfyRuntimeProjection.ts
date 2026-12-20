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
/** Tie temporary exports to their installed source and the importer evaluating them. */
import type { UnknownRecord } from '../types/common.js';

type Importer = (url: string) => Promise<UnknownRecord>;
const pending = new Map<string, { owner: string; load: Importer }>();

/** Return the installed parent only while this operation evaluates its own temporary URL. */
export function projectionOwner(url: string, load: Importer): string | undefined {
  const lease = pending.get(url);
  return lease?.load === load ? lease.owner : undefined;
}

/** Evaluate one validated projection and revoke it on either outcome. */
export async function importProjection(
  owner: string,
  source: string,
  load: Importer,
): Promise<UnknownRecord> {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  if (pending.has(url)) throw new Error('Duplicate Comfy projection URL.');
  pending.set(url, { owner, load });
  try {
    return await load(url);
  } finally {
    pending.delete(url);
    URL.revokeObjectURL(url);
  }
}
