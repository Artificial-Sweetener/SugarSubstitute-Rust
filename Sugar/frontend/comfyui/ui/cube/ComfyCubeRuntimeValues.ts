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
/** Validate the untyped host values the Cube runtime composition reads. */
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';

/** Create a stable graph UUID without depending on Comfy's private helper. */
export function createUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `sugarcube-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** Read one finite graph-space point from Comfy's mutable coordinate vector. */
export function readGraphPoint(
  value: ArrayLike<number>,
  fallback: readonly [number, number],
): [number, number] {
  const x = Number(value[0]);
  const y = Number(value[1]);
  return [Number.isFinite(x) ? x : fallback[0], Number.isFinite(y) ? y : fallback[1]];
}

/** Require one record-valued host capability. */
export function requireRecord(value: unknown, name: string): UnknownRecord {
  if (!isRecord(value)) throw new TypeError(`${name} is unavailable.`);
  return value;
}

/** Require one callable host capability. */
export function requireFunction(value: unknown, name: string): (...args: unknown[]) => unknown {
  if (typeof value !== 'function') throw new TypeError(`${name} is unavailable.`);
  return value as (...args: unknown[]) => unknown;
}

/** Read one finite positive host setting. */
export function readPositiveNumber(value: unknown, fallback: number): number {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

/** Read one non-empty external string. */
export function readNonEmptyString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Invoke one optional Comfy URL suffix provider. */
export function callOptionalString(value: unknown, receiver: UnknownRecord): string {
  if (typeof value !== 'function') return '';
  const result = value.call(receiver);
  return typeof result === 'string' ? result : '';
}
