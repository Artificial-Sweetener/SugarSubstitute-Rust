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
/** The prompt editor's spelling gateway, answered by the spellchecker's Web Worker. */
import type {
  SpellcheckGateway,
  SpellingAvailability,
  SpellingLookup,
} from '../../../../sugarprompt/services/src/index.js';
import { spellcheckReply, type SpellcheckLoad } from './SpellcheckProtocol.js';

/** The worker as the gateway uses it. */
export interface SpellcheckPort {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  addEventListener(type: 'error', listener: (event: Event) => void): void;
  terminate(): void;
}

/** The words the person added to the dictionary, kept between pages. */
export interface PersonalSpellingWords {
  read(): readonly string[];
  add(word: string): Promise<void>;
}

/**
 * How long spelling waits after each failed dictionary load before the next question may try
 * again. One entry per retry: a page tries the dictionary at most once more than this list is
 * long, and only when a prompt asks for a check, so an outage never turns into a loop.
 */
export const DICTIONARY_RETRY_WAITS_MS: readonly number[] = Object.freeze([1_000, 5_000, 30_000]);

/** What the gateway needs from its surroundings; the clock is replaceable for tests. */
export interface SpellcheckGatewayOptions {
  readonly startWorker: () => SpellcheckPort;
  readonly files: Omit<SpellcheckLoad, 'words'>;
  readonly words: PersonalSpellingWords;
  readonly report: (error: unknown) => void;
  readonly now?: () => number;
}

/**
 * Ask the worker for checks and suggestions. The dictionary loads on the first check, so a page
 * whose prompts are never checked never downloads it.
 *
 * A failed load is not final: after a wait, the next check loads the dictionary again on the
 * same worker, and a worker that stopped is replaced first, so one worker runs at a time. While a
 * wait lasts spelling reports the dictionary unavailable. Once every retry failed the page keeps
 * spelling off and says so once; editing never waits on any of this.
 */
export class WorkerSpellcheckGateway implements SpellcheckGateway {
  readonly identity = Symbol('SugarCubes spellchecker');
  readonly languageTag = 'en-US';
  readonly #options: SpellcheckGatewayOptions;
  readonly #now: () => number;
  readonly #pending = new Map<number, (reply: { ok: boolean; value: unknown }) => void>();
  #port: SpellcheckPort;
  #next = 0;
  #loaded: Promise<boolean> | null = null;
  #ready = false;
  #failures = 0;
  #retryAt = 0;
  #stopped = false;
  #exhausted = false;
  #disposed = false;

  constructor(options: SpellcheckGatewayOptions) {
    this.#options = options;
    this.#now = options.now ?? (() => performance.now());
    this.#port = this.#start();
  }

  availability(): SpellingAvailability {
    return this.#disposed || this.#exhausted || this.#waiting()
      ? { status: 'unavailable', code: 'dictionary-unavailable' }
      : { status: 'available', dictionaryAdd: true, sessionIgnore: false };
  }

  async checkWords(words: readonly string[], signal: AbortSignal): Promise<SpellingLookup> {
    return this.#ask(signal, { kind: 'check', words: [...words] });
  }

  async suggest(word: string, limit: 8, signal: AbortSignal): Promise<SpellingLookup> {
    return this.#ask(signal, { kind: 'suggest', word, limit });
  }

  async addToDictionary(word: string, signal: AbortSignal): Promise<SpellingLookup> {
    const outcome = await this.#ask(signal, { kind: 'add', word });
    if (outcome.status === 'ready' && outcome.value === true) await this.#options.words.add(word);
    return outcome;
  }

  /** Stop the worker; later questions are answered unavailable. */
  dispose(): void {
    this.#disposed = true;
    this.#port.terminate();
    this.#settleAll();
  }

  async #ask(signal: AbortSignal, request: Record<string, unknown>): Promise<SpellingLookup> {
    if (signal.aborted) return { status: 'cancelled' };
    if (!(await this.#load())) return { status: 'unavailable', code: 'dictionary-unavailable' };
    if (signal.aborted) return { status: 'cancelled' };
    const reply = await this.#send(request, signal);
    if (reply === 'cancelled') return { status: 'cancelled' };
    return reply.ok
      ? { status: 'ready', value: reply.value }
      : { status: 'unavailable', code: 'backend-unavailable' };
  }

  /** Load the dictionary once per success; a failure allows one later try per retry wait. */
  #load(): Promise<boolean> {
    if (this.#loaded) return this.#loaded;
    if (this.#disposed || this.#exhausted || this.#waiting()) return Promise.resolve(false);
    if (this.#stopped) this.#replaceWorker();
    const loading = this.#send(
      { kind: 'load', load: { ...this.#options.files, words: this.#options.words.read() } },
      null,
    ).then((reply) => {
      const loaded = reply !== 'cancelled' && reply.ok;
      if (this.#disposed) return false;
      if (loaded) this.#ready = true;
      else this.#failed();
      return loaded;
    });
    this.#loaded = loading;
    return loading;
  }

  #waiting(): boolean {
    return this.#failures > 0 && this.#now() < this.#retryAt;
  }

  /** Count one failed load and either wait for the next try or give spelling up for the page. */
  #failed(): void {
    this.#loaded = null;
    this.#failures += 1;
    const wait = DICTIONARY_RETRY_WAITS_MS[this.#failures - 1];
    if (wait === undefined) {
      this.#exhausted = true;
      this.#options.report(
        new Error(
          `Spelling is off on this page: the dictionary did not load after ${String(this.#failures)} tries.`,
        ),
      );
    } else this.#retryAt = this.#now() + wait;
  }

  #start(): SpellcheckPort {
    const port = this.#options.startWorker();
    port.addEventListener('message', (event) => {
      if (port !== this.#port) return;
      const reply = spellcheckReply(event.data);
      const settle = reply ? this.#pending.get(reply.id) : undefined;
      if (!reply || !settle) return;
      this.#pending.delete(reply.id);
      if (reply.status === 'failed') this.#options.report(new Error(reply.message));
      settle({
        ok: reply.status === 'ready',
        value: reply.status === 'ready' ? reply.value : null,
      });
    });
    port.addEventListener('error', (event) => {
      if (port !== this.#port || this.#stopped) return;
      this.#stopped = true;
      this.#options.report(new Error(`The spellchecker stopped: ${event.type}`));
      this.#settleAll();
      // A load in flight fails through its own reply; a loaded worker loses its dictionary here.
      if (this.#ready) {
        this.#ready = false;
        this.#failed();
      }
    });
    return port;
  }

  /** Retire a stopped worker before its replacement starts, so one worker runs at a time. */
  #replaceWorker(): void {
    this.#port.terminate();
    this.#stopped = false;
    this.#port = this.#start();
  }

  #settleAll(): void {
    for (const settle of this.#pending.values()) settle({ ok: false, value: null });
    this.#pending.clear();
  }

  #send(
    request: Record<string, unknown>,
    signal: AbortSignal | null,
  ): Promise<{ ok: boolean; value: unknown } | 'cancelled'> {
    if (this.#disposed || this.#stopped) return Promise.resolve({ ok: false, value: null });
    const id = ++this.#next;
    return new Promise((resolve) => {
      const abort = (): void => {
        // The worker still answers; its reply is no longer wanted.
        this.#pending.delete(id);
        resolve('cancelled');
      };
      signal?.addEventListener('abort', abort, { once: true });
      this.#pending.set(id, (reply) => {
        signal?.removeEventListener('abort', abort);
        resolve(reply);
      });
      this.#port.postMessage({ id, ...request });
    });
  }
}
