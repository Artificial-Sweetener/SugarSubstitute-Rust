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
/** Resolve source dependencies to the installed frontend objects that provide them. */
import { readFileSync } from 'node:fs';

interface MemberRequest {
  owner: string;
  key: string;
}

const registry: Record<string, { aliases: string[]; classifications: string[] }> = JSON.parse(
  readFileSync(new URL('./native-member-receivers.json', import.meta.url), 'utf8'),
);
const aliases = new Map<string, string>();
const classifications = new Map<string, string[]>();
for (const [owner, rule] of Object.entries(registry)) {
  for (const alias of rule.aliases) aliases.set(alias, owner);
  for (const kind of rule.classifications) {
    classifications.set(kind, [...(classifications.get(kind) ?? []), owner]);
  }
}

/** Return one installed-object check per consumed member, regardless of caller count. */
export function nativeMemberRequests(inventory: Record<string, string[]>): MemberRequest[] {
  const members = new Map<string, MemberRequest>();
  for (const [source, expressions] of Object.entries(inventory)) {
    for (const expression of expressions) {
      const classified = /^host ([\w ]+) ([\w$]+)$/.exec(expression);
      const access =
        /^(?:typed host member|host member|host adapter member) (?:this\.(?:#?options\.)?)?([\w$]+)\??\.([\w$]+)$/.exec(
          expression,
        );
      const alias = access && aliases.get(access[1]!.toLowerCase());
      const owners = classified
        ? (classifications.get(classified[1]!) ?? [])
        : alias
          ? [alias]
          : [];
      if (!owners.length && expression.startsWith('typed host member ')) {
        throw new Error(source + ': add a representative installed object for ' + expression);
      }
      const key = (classified ?? access)?.[2];
      if (key) for (const owner of owners) members.set(owner + '.' + key, { owner, key });
    }
  }
  return [...members.entries()]
    .sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([, value]) => value);
}
