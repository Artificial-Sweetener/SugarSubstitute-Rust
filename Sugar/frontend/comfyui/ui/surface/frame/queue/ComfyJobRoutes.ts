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
/** Native job-list filters, detail lookups and cancellation addresses consumed by the queue. */
export const ACTIVE_COMFY_JOBS = '/jobs?status=in_progress,pending&limit=200&offset=0';
/** Read the latest 64 terminal jobs using the native status filters. */
export const FINISHED_COMFY_JOBS = '/jobs?status=completed,failed,cancelled&limit=64&offset=0';
/** Post a batch of native job IDs to the host cancellation action. */
export const CANCEL_COMFY_JOBS = '/jobs/cancel';

/** Preserve the host job ID as one encoded path segment. */
export function comfyJobPath(id: string): string {
  return `/jobs/${encodeURIComponent(id)}`;
}

/** Single-job cancellation adds the native action to that same encoded detail path. */
export function cancelComfyJobPath(id: string): string {
  return `${comfyJobPath(id)}/cancel`;
}
