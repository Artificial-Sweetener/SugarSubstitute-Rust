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
/** Read SugarCubes HTTP failures without coupling operations to one route's wire format. */
import { isRecord, type UnknownRecord } from '../types/common.js';

/** Preserve feature-specific fields for typed validation by the caller. */
export interface BackendFailure {
  readonly message: string;
  readonly detail: string;
  readonly fields: UnknownRecord;
  readonly text: string;
}

/** Accept repository diagnostics and the flat errors used by input and model routes. */
export function backendFailure(body: unknown): BackendFailure {
  const raw = isRecord(body) ? body.error : null;
  const fields = isRecord(raw) && !Array.isArray(raw) ? raw : {};
  const message =
    typeof raw === 'string'
      ? raw.trim()
      : typeof fields.message === 'string'
        ? fields.message.trim()
        : '';
  const detail = backendDetail(fields);
  return {
    message,
    detail,
    fields,
    text: [message, detail === message ? '' : detail].filter(Boolean).join(' '),
  };
}

/** Keep the explicit display text when provided, otherwise show literal structured details. */
export function backendDetail(fields: unknown): string {
  if (!isRecord(fields)) return '';
  if (typeof fields.detail === 'string' && fields.detail.trim()) return fields.detail.trim();
  const value = fields.details;
  if (typeof value === 'string') return value.trim();
  if (!isRecord(value)) return '';
  try {
    return JSON.stringify(value) ?? '';
  } catch {
    // A host adapter can supply cyclic values outside JSON.
    return '';
  }
}
