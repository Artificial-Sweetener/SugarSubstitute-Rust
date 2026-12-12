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
/** Compile native bridge direction and version admission from the released wire schemas. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { format, resolveConfig } from 'prettier';
import { isDeepStrictEqual } from 'node:util';

type JSONObject = Record<string, unknown>;
type Direction = 'control' | 'notification' | 'ordinary' | 'reply' | 'cancel';
type Admission = Record<string, Record<string, Partial<Record<Direction, string[]>>>>;

const directions = [
  ['host', [], ['HostDescriptionMessage']],
  ['memory', ['MemoryClientMessage'], ['MemoryAllowanceMessage']],
  ['updates', ['UpdatesClientMessage'], ['UpdatesHostMessage']],
  ['updates-v2', ['UpdatesClientMessage'], ['UpdatesHostMessage']],
  ['release-notes', ['ReleaseNotesClientMessage'], ['ReleaseNotesHostMessage']],
  ['session-notice', ['SessionNoticeClientMessage'], ['SessionNoticeHostMessage']],
  ['session-notice-v2', ['SessionNoticeClientMessage'], ['SessionNoticeHostMessage']],
  ['file-drag', [], ['FileDragHostMessage']],
  ['backend', ['BackendClientMessage'], ['BackendStateMessage']],
  ['backend-v2', ['BackendControlMessage'], []],
  ['update-report', ['UpdateReportClientMessage'], ['UpdateReportStateMessage']],
  ['file-choice', ['FileChoiceClientMessage'], ['FileChoiceHostMessage']],
  ['canvas-renderer', ['CanvasRendererClientMessage'], ['CanvasRendererStateMessage']],
  [
    'panel',
    ['PanelReady', 'PanelApplied', 'PanelPong', 'PanelRejected'],
    ['PanelConfigure', 'PanelPing'],
  ],
] as const;

function object(value: unknown): JSONObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new TypeError('Expected a wire schema object.');
  return value as JSONObject;
}

function schema(root: string, name: string): JSONObject {
  const source: unknown = JSON.parse(readFileSync(path.join(root, `${name}.schema.json`), 'utf8'));
  return object(source);
}

function definitions(root: string, name: string): JSONObject {
  return object(schema(root, name).$defs);
}

function members(defs: JSONObject, name: string): readonly JSONObject[] {
  const definition = object(defs[name]);
  if (!Array.isArray(definition.oneOf)) return [definition];
  return definition.oneOf.flatMap((option: unknown) => {
    const reference = object(option).$ref;
    if (typeof reference !== 'string' || !reference.startsWith('#/$defs/'))
      throw new Error(`Wire union ${name} does not reference a local definition.`);
    return members(defs, reference.slice('#/$defs/'.length));
  });
}

/** Read type and version constants verbatim, keeping direction in the schema's named unions. */
export function bridgeAdmission(root: string): Admission {
  const result: Admission = {};
  const append = (definition: JSONObject, direction: Direction): void => {
    const props = object(definition.properties);
    const protocol = object(props.protocol).const;
    const version = object(props.version).const;
    const type = object(props.type).const;
    if (
      typeof protocol !== 'string' ||
      typeof version !== 'number' ||
      !Number.isSafeInteger(version) ||
      typeof type !== 'string'
    )
      throw new TypeError('A bridge message requires protocol, version and type constants.');
    const versions = (result[protocol] ??= {});
    const kinds = (versions[String(version)] ??= {});
    const types = (kinds[direction] ??= []);
    if (!types.includes(type)) types.push(type);
  };
  for (const [schema, client, host] of directions) {
    const defs = definitions(root, schema);
    for (const name of client)
      for (const message of members(defs, name)) append(message, 'control');
    for (const name of host)
      for (const message of members(defs, name)) append(message, 'notification');
  }
  const canvas = definitions(root, 'canvas');
  for (const [name, value] of Object.entries(canvas)) {
    // The native panel exposes document sources, not the editor image-insertion operation.
    if (name === 'CanvasInsertRequest' || name === 'CanvasInsertReply') continue;
    const definition = object(value);
    const props = definition.properties === undefined ? null : object(definition.properties);
    if (!props?.protocol || !props.type) continue;
    const type = object(props.type).const;
    if (type === 'cancel') append(definition, 'cancel');
    else if (name.endsWith('Request')) append(definition, 'ordinary');
    else if (name.endsWith('Reply')) append(definition, 'reply');
    else if (name.endsWith('Changed')) append(definition, 'notification');
    else throw new Error(`Canvas message ${name} has no bridge direction.`);
  }
  const packed = schema(root, 'canvas-overview-v4');
  const overview = object(object(canvas.CanvasSurfaceOverviewRequest).properties);
  append(
    {
      properties: {
        ...object(packed.properties),
        protocol: overview.protocol,
        type: overview.type,
      },
    },
    'ordinary',
  );
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(import.meta.dirname, '../../integrations/contracts');
  const output = path.join(root, 'BridgeAdmission.generated.json');
  const expected = bridgeAdmission(root);
  if (process.argv[2] === '--check') {
    const actual: unknown = JSON.parse(readFileSync(output, 'utf8'));
    if (!isDeepStrictEqual(actual, expected)) throw new Error('Native bridge admission is stale.');
  } else {
    const configuration = await resolveConfig(output);
    writeFileSync(
      output,
      await format(JSON.stringify(expected), { ...configuration, filepath: output }),
    );
  }
}
