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
/** Prove native observer ownership is enforced through aliases and scoped host contracts. */
import { afterEach, expect, test } from '@jest/globals';
import ts from 'typescript';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { auditInvalidation } from '../../../scripts/invalidation-audit.js';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** Compile a real DOM-typed source fixture with isolated policy ownership. */
function audit(source: string, approved = false, landmarks?: string) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'sc-observer-audit-'));
  roots.push(root);
  mkdirSync(path.join(root, 'frontend'));
  const file = path.join(root, 'frontend/feature.ts');
  if (landmarks) writeFileSync(path.join(root, 'frontend/landmarks.ts'), landmarks);
  writeFileSync(file, source);
  const program = ts.createProgram([file], { target: ts.ScriptTarget.ES2022, strict: true });
  return auditInvalidation(program, root, new Set(approved ? ['frontend/feature.ts'] : []));
}

test('rejects direct, alias and defaultView constructors outside the native owner', () => {
  expect(audit('new MutationObserver(() => {});')).toEqual([
    expect.objectContaining({ rule: 'UI_OBSERVER_OWNER' }),
  ]);
  expect(audit('const Watch = window.MutationObserver; new Watch(() => {});')).toHaveLength(1);
  expect(
    audit('const Watch = document.defaultView?.MutationObserver; if(Watch) new Watch(() => {});'),
  ).toHaveLength(1);
  expect(audit('new MutationObserver(() => {});', true)).toEqual([]);
  expect(audit('class Watch extends MutationObserver {} new Watch(() => {});')).toHaveLength(1);
  expect(
    audit(
      'declare const observer:MutationObserver; observer.observe(document.body,{subtree:true});',
    ),
  ).toEqual([
    expect.objectContaining({ rule: 'UI_OBSERVER_OWNER' }),
    expect.objectContaining({ rule: 'UI_DOCUMENT_OBSERVER' }),
  ]);
});

test('does not confuse an unrelated same-name class with the native browser contract', () => {
  expect(audit('export {}; class MutationObserver {} new MutationObserver();')).toEqual([]);
});

test('approved local owners cannot start observing the document subtree through a root alias', () => {
  expect(
    audit(
      'const observer=new MutationObserver(()=>{}); const root=document.body; observer.observe(root,{subtree:true});',
      true,
    ),
  ).toEqual([expect.objectContaining({ rule: 'UI_DOCUMENT_OBSERVER' })]);
  expect(
    audit(
      'const observer=new MutationObserver(()=>{}); observer.observe(document.body,{attributes:true});',
      true,
    ),
  ).toEqual([]);
  expect(
    audit(
      'const observer=new MutationObserver(()=>{}); observer.observe(document.body,{subtree:false,attributes:true});',
      true,
    ),
  ).toEqual([]);
});

test('rejects wildcard and dynamic surface selectors and permits declared scoped constants', () => {
  const declaration = 'class HostSurfaceObserver {constructor(root:Node,selector:string){}};';
  expect(audit(declaration + 'new HostSurfaceObserver(document.body,"*");')).toHaveLength(1);
  expect(
    audit(
      declaration +
        'const selector=location.hash; new HostSurfaceObserver(document.body,selector);',
    ),
  ).toHaveLength(1);
  expect(
    audit(
      declaration + 'const selector=".lg-node"; new HostSurfaceObserver(document.body,selector);',
    ),
  ).toEqual([]);
});

test('resolves imported landmark values and rejects dynamic or wildcard imports', () => {
  const consumer =
    'import { landmark as selector } from "./landmarks.js";' +
    'class HostSurfaceObserver {constructor(root:Node,selector:string){}};' +
    'new HostSurfaceObserver(document.body,selector);';
  expect(audit(consumer, false, 'export const landmark=".actionbar-container";')).toEqual([]);
  for (const source of [
    'export const landmark="*";',
    'export let landmark=".native";',
    'export const landmark=location.hash;',
  ]) {
    expect(audit(consumer, false, source)).toEqual([
      expect.objectContaining({ rule: 'UI_SURFACE_SCOPE' }),
    ]);
  }
});

test('checks the actual selector in a frozen landmark table and rejects mutable, computed and wildcard surfaces', () => {
  const consumer =
    'import { scopes } from "./landmarks.js";class HostSurfaceObserver {constructor(root:Node,selector:string){}};' +
    'new HostSurfaceObserver(document.body, `${scopes.graph}, .panel`);';
  expect(
    audit(
      consumer,
      false,
      'const id="graph-canvas-container"; export const scopes=Object.freeze({graph:`#${id}`} as const);',
    ),
  ).toEqual([]);
  expect(
    audit(
      consumer,
      false,
      'const graph=".native", menu=".menu"; export const scopes=Object.freeze({menu, graph: (graph + ",") + menu});',
    ),
  ).toEqual([]);
  expect(
    audit(consumer, false, 'const graph=".native"; export const scopes=Object.freeze({graph});'),
  ).toEqual([]);
  expect(
    audit(
      consumer,
      false,
      'export const scopes=Object.freeze({graph:".native", item(id:string){return `#${id}`;}});',
    ),
  ).toEqual([]);
  for (const source of [
    'const graph=".native," + "*"; export const scopes=Object.freeze({graph});',
    'let graph=".native"; export const scopes=Object.freeze({graph});',
    'const graph=".native" + (location.hash as ".known"); export const scopes=Object.freeze({graph});',
    'const graph=".native" + 1; export const scopes=Object.freeze({graph});',
    'export const scopes=Object.freeze({graph:"*"});',
    'export const scopes=Object.freeze({graph:".native", graph(){return "*";}});',
    'export const scopes=Object.freeze({graph:".native", get menu(){return "*";}});',
    'export const scopes={graph:".native"} as const;',
    'export const scopes=Object.freeze({graph:location.hash as ".native"});',
    'const fake={freeze: (x:unknown)=>({graph:"*"})}; export const scopes=fake.freeze({graph:".native"});',
    'export const scopes=Object.freeze({graph:".native", ...JSON.parse(location.hash)});',
  ])
    expect(audit(consumer, false, source)).toEqual([
      expect.objectContaining({ rule: 'UI_SURFACE_SCOPE' }),
    ]);
});
