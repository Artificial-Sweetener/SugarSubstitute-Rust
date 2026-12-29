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
/** Tell the person when the ComfyUI their host runs has stopped, and offer to start it again. */
import type { BackendState, BackendWatcher, RunningControls } from './HostBackendLink.js';

/** What the outage notice shows through; each piece already exists in the page. */
export interface BackendOutagePresenter {
  /**
   * Ask before something happens; resolves true when the person agrees. Aborting `withdrawn`
   * takes the question away unanswered.
   */
  confirm(title: string, message: string, agree: string, withdrawn: AbortSignal): Promise<boolean>;
  toast(severity: 'success' | 'info' | 'warn', summary: string, detail: string): void;
  /** Show a notice that stays; answers with its withdrawal, or `null` when nothing was shown. */
  standingToast(severity: 'warn', summary: string, detail: string): (() => void) | null;
  report(error: unknown): void;
}

interface Outage {
  title: string;
  message: string;
}
const STOPPED: Outage = {
  title: 'ComfyUI stopped',
  message: 'ComfyUI is not running, so nothing can be generated until it starts again.',
};
const NOT_STARTED: Outage = {
  title: 'ComfyUI did not start',
  message: 'ComfyUI could not be started, so nothing can be generated until it runs again.',
};

/**
 * Follow one host's backend and keep the person informed.
 *
 * When ComfyUI stops they are asked whether to restart it, as soon as the host can, and the offer
 * stays in the application menu (`restart`) if they would rather wait. Starting it is never done
 * without them. They are told when a restart begins, when ComfyUI is back and when it did not
 * start. Only the newest state stands on screen: a notice or question about an earlier one is
 * withdrawn. A restart they asked for lasts until the host answers: ComfyUI stops, however long
 * that takes, or the host refuses by stating again that it runs.
 */
export class BackendOutageNotice implements BackendWatcher {
  #retry: (() => boolean) | null = null;
  #down = false;
  #controls: RunningControls | null = null;
  #confirmation: AbortController | null = null;
  #restarting = false;
  /** What the current outage is: a ComfyUI that ended, or a start that led to none. */
  #outage = STOPPED;
  #asked = -1;
  /** Takes back the notice or question now standing for an earlier state. */
  #withdraw: (() => void) | null = null;

  constructor(private readonly present: BackendOutagePresenter) {}

  /** The current document can be replaced while its backend stays running. */
  get canReload(): boolean {
    return !!this.#controls?.reload && !this.#restarting;
  }

  /** Ask the host to replace only the current frontend. */
  reload(): void {
    if (this.canReload && !this.#controls?.reload?.())
      this.present.toast(
        'warn',
        'Could not reload the frontend',
        'Try again from the application menu.',
      );
  }

  /** Clear stale menu actions and withdraw a question when the document retires. */
  disconnected(): void {
    this.#confirmation?.abort();
    this.#confirmation = null;
    this.#controls = null;
    this.#retry = null;
    this.#restarting = false;
    this.#down = false;
    this.#outage = STOPPED;
    this.#asked = -1;
    this.#stand(null);
  }

  /** Whether the host can start ComfyUI again now. */
  get canRestart(): boolean {
    return this.#retry !== null || (!!this.#controls?.restart && !this.#restarting);
  }

  /** Ask the host to start ComfyUI again; does nothing unless it can. */
  restart(): void {
    const retry = this.#retry;
    if (retry) {
      this.#retry = null;
      this.#stand(null);
      if (!retry() && this.#down) {
        this.#retry = retry;
        this.#stand(
          this.present.standingToast(
            'warn',
            this.#outage.title,
            'Try Restart ComfyUI in the application menu again.',
          ),
        );
      }
    } else if (this.#controls?.restart && !this.#confirmation && !this.#restarting) {
      void this.#confirmRestart(this.#controls.restart);
    }
  }

  async #confirmRestart(request: () => boolean): Promise<void> {
    const question = new AbortController();
    this.#confirmation = question;
    try {
      const agreed = await this.present.confirm(
        'Restart ComfyUI?',
        'Restarting stops running jobs. Close any other windows using this backend first. This workspace stays open.',
        'Restart ComfyUI',
        question.signal,
      );
      if (agreed && !question.signal.aborted && this.#controls?.restart === request) {
        this.#restarting = true;
        if (!request()) {
          this.#restarting = false;
          this.present.toast(
            'warn',
            'Could not request restart',
            'Try again from the application menu.',
          );
        }
      }
    } catch (error: unknown) {
      this.present.report(error);
    } finally {
      if (this.#confirmation === question) this.#confirmation = null;
    }
  }

  /** Hear the backend's newest state from the host. */
  state(state: BackendState, retry: () => boolean, controls: RunningControls): void {
    this.#confirmation?.abort();
    this.#confirmation = null;
    this.#controls = state.status === 'running' ? controls : null;
    this.#retry = state.status === 'retry-ready' ? retry : null;
    switch (state.status) {
      case 'running':
        this.#stand(null);
        if (this.#down) this.present.toast('success', 'ComfyUI is running again', '');
        else if (this.#restarting)
          this.present.toast(
            'warn',
            'ComfyUI was not restarted',
            'Close any other windows using this backend and try again.',
          );
        this.#restarting = false;
        this.#down = false;
        this.#outage = STOPPED;
        return;
      case 'stopped':
        // The host is still clearing up what ended and says when it can start ComfyUI again.
        this.#stand(null);
        this.#down = true;
        return;
      case 'retrying':
        this.#restarting = false;
        this.#stand(null);
        this.#down = true;
        this.#outage = NOT_STARTED;
        this.present.toast('info', 'Restarting ComfyUI…', '');
        return;
      case 'retry-ready':
        if (this.#restarting) {
          this.#restarting = false;
          this.restart();
          return;
        }
        this.#down = true;
        if (this.#asked === state.revision) return;
        this.#asked = state.revision;
        void this.#offer(state.revision);
    }
  }

  /** Withdraw what stood for the earlier state and remember what stands now. */
  #stand(withdraw: (() => void) | null): void {
    const earlier = this.#withdraw;
    this.#withdraw = withdraw;
    earlier?.();
  }

  async #offer(revision: number): Promise<void> {
    const question = new AbortController();
    const withdraw = (): void => question.abort();
    const { title, message } = this.#outage;
    this.#stand(withdraw);
    try {
      const agreed = await this.present.confirm(title, message, 'Restart ComfyUI', question.signal);
      // An answered question no longer stands.
      if (this.#withdraw === withdraw) this.#withdraw = null;
      // The state may have moved on while the question was open.
      if (question.signal.aborted || this.#asked !== revision || !this.#retry) return;
      if (agreed) this.restart();
      else
        this.#stand(
          this.present.standingToast(
            'warn',
            title,
            'Choose Restart ComfyUI in the application menu when you want it back.',
          ),
        );
    } catch (error: unknown) {
      this.present.report(error);
    }
  }
}
