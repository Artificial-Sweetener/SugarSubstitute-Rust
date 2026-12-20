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
/** Distinguish temporary installed-asset transport failures from incompatible native components. */

/** Preserve the request context and underlying network failure for recovery and diagnostics. */
export class ComfyRuntimeAssetUnavailableError extends Error {
  /** Identify one unavailable installed asset without misclassifying renderer compatibility. */
  constructor(
    readonly url: string,
    cause: unknown,
  ) {
    super('Waiting for the ComfyUI connection to load native controls.', { cause });
    this.name = 'ComfyRuntimeAssetUnavailableError';
  }
}

/** Receive only the browser response fields required to classify an installed asset request. */
export type ComfyRuntimeAssetRequester = (
  url: string,
  options: { signal: AbortSignal },
) => Promise<Pick<Response, 'ok' | 'status' | 'text'> & Partial<Pick<Response, 'body'>>>;

const REQUEST_BOUND_MS = 5_000;
const HEARTBEAT_MS = 250;
const LATE_HEARTBEAT_CREDIT_MS = 1_000;

/**
 * Abort a request once the page has been able to receive its answer for the request bound.
 *
 * A page frozen by a busy machine cannot consume an answer that has already arrived, and a single
 * wall-clock timer comes due during the freeze and fires first on wake-up, reporting a healthy
 * connection as unavailable. The bound therefore counts the time the page was running: a heartbeat
 * that arrives late counts for a bounded credit, however long the page was frozen before it.
 *
 * Returns the release that retires the heartbeat once the request has settled.
 */
function abortAfterResponsiveTime(controller: AbortController): () => void {
  let responsive = 0;
  let last = performance.now();
  const heartbeat = globalThis.setInterval(() => {
    const now = performance.now();
    responsive += Math.min(now - last, LATE_HEARTBEAT_CREDIT_MS);
    last = now;
    if (responsive < REQUEST_BOUND_MS) return;
    globalThis.clearInterval(heartbeat);
    controller.abort();
  }, HEARTBEAT_MS);
  return () => globalThis.clearInterval(heartbeat);
}

/** Account for decoded bytes before retaining each chunk, including overlapping responses. */
async function readBoundedBody(
  response: Awaited<ReturnType<ComfyRuntimeAssetRequester>>,
  charge: (bytes: number) => void,
): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    charge(new Blob([text]).size);
    return text;
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return text + decoder.decode();
      charge(chunk.value.byteLength);
      text += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error: unknown) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Fetch installed module text with a bounded request and explicit transport classification. */
export async function fetchComfyRuntimeText(
  url: string,
  request: ComfyRuntimeAssetRequester = (path, options) =>
    fetch(path, { ...options, redirect: 'error', mode: 'same-origin' }),
  session?: { signal: AbortSignal; charge(bytes: number): void },
): Promise<string> {
  const controller = new AbortController();
  if (session?.signal.aborted) throw new DOMException('Discovery retired.', 'AbortError');
  const release = session ? null : abortAfterResponsiveTime(controller);
  try {
    const response = await request(url, { signal: session?.signal ?? controller.signal });
    if (!response.ok) {
      const failure = new Error(
        `Comfy runtime asset request failed with status ${response.status}.`,
      );
      if (response.status === 408 || response.status === 429 || response.status >= 500)
        throw new ComfyRuntimeAssetUnavailableError(url, failure);
      throw failure;
    }
    return await (session ? readBoundedBody(response, session.charge) : response.text());
  } catch (error: unknown) {
    if (
      error instanceof TypeError ||
      (error instanceof DOMException && error.name === 'AbortError')
    )
      throw new ComfyRuntimeAssetUnavailableError(url, error);
    throw error;
  } finally {
    release?.();
  }
}

/** Recognize browser module transport failures without retrying invalid imports or evaluated code. */
export function isComfyModuleTransportFailure(error: unknown): boolean {
  return (
    error instanceof TypeError &&
    /failed to fetch|error loading dynamically imported module|importing a module script failed/i.test(
      error.message,
    )
  );
}
