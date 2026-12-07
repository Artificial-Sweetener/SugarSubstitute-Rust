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
 * Decide which browser failures a scenario must answer for.
 *
 * A scenario fails on any uncaught page error and on any console or resource failure attributed to
 * SugarCubes, unless the scenario declares that exact failure as the behavior it provokes, or the
 * failure is an uncaught error a review named as ComfyUI's own.
 */
import type { TestInfo } from '@playwright/test';

/** One browser failure as the diagnostics capture records it. */
export interface BrowserFailure {
  kind: 'console' | 'exception' | 'resource';
  message: string;
  url?: string;
  lineNumber?: number;
  stack?: string;
}

/** An uncaught error reviewed as raised by ComfyUI itself, with the evidence for that review. */
export interface ComfyOwnedPageError {
  message: string;
  origin: string;
  evidence: string;
}

/** The annotation a scenario adds for each failure it provokes on purpose. */
export const EXPECTED_BROWSER_ERROR = 'expected-browser-error';

/**
 * Uncaught errors reviewed as ComfyUI's own. Each names the exact message and the Comfy asset whose
 * frame raises it; an error that also passes through SugarCubes code is never matched here.
 */
export const COMFY_OWNED_PAGE_ERRORS: readonly ComfyOwnedPageError[] = [];

const SUGARCUBES_ASSET = '/extensions/SugarCubes/';

/** Whether the failure comes from SugarCubes code or names itself as a SugarCubes failure. */
export function isSugarCubesFailure(failure: BrowserFailure): boolean {
  return (
    (failure.url ?? '').includes(SUGARCUBES_ASSET) ||
    (failure.stack ?? '').includes(SUGARCUBES_ASSET) ||
    failure.message.startsWith('SugarCubes') ||
    failure.message.includes("'SugarCubes.")
  );
}

/** Whether a review named this uncaught error as ComfyUI's own. */
function isComfyOwned(failure: BrowserFailure, reviewed: readonly ComfyOwnedPageError[]): boolean {
  return (
    failure.kind === 'exception' &&
    !isSugarCubesFailure(failure) &&
    reviewed.some(
      (error) => failure.message === error.message && (failure.stack ?? '').includes(error.origin),
    )
  );
}

/**
 * Return the failures the scenario did not declare and no review attributes to ComfyUI.
 *
 * Args:
 *   failures: Every failure the page reported during the scenario.
 *   declared: Message fragments of the failures the scenario provokes on purpose.
 *   reviewed: Uncaught errors reviewed as ComfyUI's own.
 */
export function unexpectedBrowserFailures(
  failures: readonly BrowserFailure[],
  declared: readonly string[],
  reviewed: readonly ComfyOwnedPageError[] = COMFY_OWNED_PAGE_ERRORS,
): BrowserFailure[] {
  return failures.filter(
    (failure) =>
      (failure.kind === 'exception' || isSugarCubesFailure(failure)) &&
      !declared.some((fragment) => failure.message.includes(fragment)) &&
      !isComfyOwned(failure, reviewed),
  );
}

/** Declare a failure the scenario provokes on purpose, by a fragment of its message. */
export function expectBrowserError(info: TestInfo, fragment: string): void {
  info.annotations.push({ type: EXPECTED_BROWSER_ERROR, description: fragment });
}

/** Read the failures a scenario declared. */
export function declaredBrowserErrors(info: Pick<TestInfo, 'annotations'>): string[] {
  return info.annotations.flatMap((annotation) =>
    annotation.type === EXPECTED_BROWSER_ERROR && annotation.description
      ? [annotation.description]
      : [],
  );
}

/** Describe unexpected failures as one readable assertion message. */
export function describeUnexpectedFailures(failures: readonly BrowserFailure[]): string {
  return [
    'The scenario raised browser errors it does not declare:',
    ...failures.map(
      (failure) =>
        `- ${failure.kind}: ${failure.message}` +
        (failure.url
          ? ` (${failure.url}${failure.lineNumber === undefined ? '' : `:${String(failure.lineNumber + 1)}`})`
          : ''),
    ),
  ].join('\n');
}
