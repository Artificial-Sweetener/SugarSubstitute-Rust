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
/** Define relation field meaning independently of widget presentation. */
const aliases: Readonly<Record<string, string>> = {
  noise_seed: 'seed',
  sampler: 'sampler_name',
  sampling_method: 'sampler_name',
  cfg_scale: 'cfg',
  guidance_scale: 'cfg',
};

/** Normalize field names while retaining distinct meanings such as variation seed. */
export function semanticFieldName(name: string): string {
  const normalized = name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
  return Object.hasOwn(aliases, normalized) ? (aliases[normalized] ?? normalized) : normalized;
}

/** Prefer canonical spellings before other primary seed aliases. */
export function primarySeedInputs(inputs: Readonly<Record<string, unknown>>): string[] {
  const names = Object.keys(inputs).filter((name) => semanticFieldName(name) === 'seed');
  const rank = (name: string): number => (name === 'seed' ? 0 : name === 'noise_seed' ? 1 : 2);
  return names.sort((a, b) => rank(a) - rank(b));
}
