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
/**
 * Name the file behind each model choice so two choices never read alike.
 *
 * Provider and sidecar metadata can give different files the same title and version, and files
 * in different folders can share a filename. A choice is committed by its Comfy value, so its file
 * label comes from that value: the filename, with as many parent folders as it takes to tell it
 * apart from every other choice that ends in the same filename.
 */

/** A choice as the labels see it: the value Comfy stores for it and the name it is shown by. */
export interface ModelFileChoice {
  readonly value: string;
  /** Empty for a host-labeled literal whose value is not a path. */
  readonly relativePath: string;
  readonly title: string;
  readonly version: string;
}

/** The value's path segments, or none when the choice names no file. */
function segments(choice: ModelFileChoice): readonly string[] {
  if (!choice.relativePath) return [];
  return choice.value.replaceAll('\\', '/').split('/').filter(Boolean);
}

/** The trailing `size` segments of a path, compared as Windows and macOS compare names. */
function suffix(path: readonly string[], size: number): string {
  return path.slice(-size).join('/').toLowerCase();
}

/**
 * The file of each choice in `choices` whose name another of them goes by: the shortest trailing
 * path no other choice ends with. A choice known by its name alone gets no label.
 */
export function modelFileLabels(choices: readonly ModelFileChoice[]): ReadonlyMap<string, string> {
  const paths = new Map<string, readonly string[]>();
  for (const choice of choices) {
    const parts = segments(choice);
    if (parts.length) paths.set(choice.value, parts);
  }
  const byName = new Map<string, (readonly string[])[]>();
  for (const parts of paths.values()) {
    const name = suffix(parts, 1);
    byName.set(name, [...(byName.get(name) ?? []), parts]);
  }
  const shared = sharedModelNames(choices);
  const labels = new Map<string, string>();
  for (const choice of choices) {
    const { value } = choice;
    const parts = paths.get(value);
    if (!parts || !shared.has(modelChoiceName(choice).toLowerCase())) continue;
    const peers = (byName.get(suffix(parts, 1)) ?? []).filter((peer) => peer !== parts);
    let depth = 1;
    while (
      depth < parts.length &&
      peers.some((peer) => suffix(peer, depth) === suffix(parts, depth))
    )
      depth += 1;
    labels.set(value, parts.slice(-depth).join('/'));
  }
  return labels;
}

/** The name a choice is shown by: its title and, where it has one, its version. */
export function modelChoiceName(choice: Pick<ModelFileChoice, 'title' | 'version'>): string {
  return [choice.title, choice.version].filter(Boolean).join(' - ');
}

/** The shown names, case folded, that more than one choice in `choices` goes by. */
function sharedModelNames(choices: readonly ModelFileChoice[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const choice of choices) {
    const name = modelChoiceName(choice).toLowerCase();
    if (seen.has(name)) shared.add(name);
    seen.add(name);
  }
  return shared;
}
