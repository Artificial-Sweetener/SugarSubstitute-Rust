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
/** Capture attributable browser failures alongside the full console transcript. */
import type { ConsoleMessage, Page, TestInfo } from '@playwright/test';

interface BrowserFailure {
  kind: 'console' | 'exception' | 'resource';
  message: string;
  url?: string;
  lineNumber?: number;
  stack?: string;
}

async function consoleFailure(event: ConsoleMessage): Promise<BrowserFailure> {
  const failure: BrowserFailure = { kind: 'console', message: event.text(), ...event.location() };
  const [headline, detail] = event.args();
  if (!headline || !detail || !failure.url?.includes('/extensions/SugarCubes/')) return failure;
  try {
    const [label, reason] = await Promise.all([
      headline.jsonValue(),
      detail.evaluate((value: unknown) => {
        if (!value || typeof value !== 'object') return undefined;
        const error = 'error' in value ? value.error : value;
        if (error instanceof Error) return { message: error.message, stack: error.stack };
        if ('reason' in value && typeof value.reason === 'string') return { message: value.reason };
        return undefined;
      }),
    ]);
    if (typeof label === 'string' && reason) {
      failure.message = label.includes(reason.message) ? label : label + ': ' + reason.message;
      if (reason.stack !== undefined) failure.stack = reason.stack;
    }
  } catch {
    // A navigation can destroy a console argument's execution context before it is read.
  }
  return failure;
}

export function captureBrowserDiagnostics(page: Page): (info: TestInfo) => Promise<void> {
  const messages: string[] = [];
  const failures: Promise<BrowserFailure>[] = [];
  page.on('pageerror', (error) => {
    messages.push(error.stack ?? error.message);
    failures.push(
      Promise.resolve({
        kind: 'exception',
        message: error.message,
        ...(error.stack !== undefined ? { stack: error.stack } : {}),
      }),
    );
  });
  page.on('response', (response) => {
    if (
      response.status() >= 400 &&
      new URL(response.url()).pathname.startsWith('/extensions/SugarCubes/')
    ) {
      failures.push(
        Promise.resolve({
          kind: 'resource',
          message: 'HTTP ' + response.status(),
          url: response.url(),
        }),
      );
    }
  });
  page.on('console', (event) => {
    if (event.type() === 'error') failures.push(consoleFailure(event));
    if (['warning', 'error'].includes(event.type())) messages.push(event.text());
  });
  return async (info) => {
    await info.attach('browser-errors', {
      body: JSON.stringify(await Promise.all(failures)),
      contentType: 'application/json',
    });
    await info.attach('browser-diagnostics', {
      body: messages.join('\n'),
      contentType: 'text/plain',
    });
  };
}
