const STOPPED = 'ComfyUI stopped';
/**
 * Follow one host's backend and keep the person informed.
 *
 * When ComfyUI stops they are told; once the host can start it again they are asked whether to,
 * and the offer stays in the application menu (`restart`) if they would rather wait. Starting it is
 * never done without them. They are told when a restart begins and when ComfyUI is back. Only
 * the newest state stands on screen: a notice or question about an earlier one is withdrawn.
 */
export class BackendOutageNotice {
    present;
    #retry = null;
    #down = false;
    #controls = null;
    #confirmation = null;
    #restarting = false;
    #deadline = null;
    #asked = -1;
    #cancelDeadline() {
        if (this.#deadline !== null)
            clearTimeout(this.#deadline);
        this.#deadline = null;
    }
    /** Takes back the notice or question now standing for an earlier state. */
    #withdraw = null;
    constructor(present) {
        this.present = present;
    }
    /** The current document can be replaced while its backend stays running. */
    get canReload() {
        return !!this.#controls?.reload && !this.#restarting;
    }
    /** Ask the host to replace only the current frontend. */
    reload() {
        if (this.canReload && !this.#controls?.reload?.())
            this.present.toast('warn', 'Could not reload the frontend', 'Try again from the application menu.');
    }
    /** Clear stale menu actions and withdraw a question when the document retires. */
    disconnected() {
        this.#cancelDeadline();
        this.#confirmation?.abort();
        this.#confirmation = null;
        this.#controls = null;
        this.#retry = null;
        this.#restarting = false;
        this.#down = false;
        this.#asked = -1;
        this.#stand(null);
    }
    /** Whether the host can start ComfyUI again now. */
    get canRestart() {
        return this.#retry !== null || (!!this.#controls?.restart && !this.#restarting);
    }
    /** Ask the host to start ComfyUI again; does nothing unless it can. */
    restart() {
        const retry = this.#retry;
        if (retry) {
            this.#retry = null;
            this.#stand(null);
            if (!retry() && this.#down) {
                this.#retry = retry;
                this.#stand(this.present.standingToast('warn', STOPPED, 'Try Restart ComfyUI in the application menu again.'));
            }
        }
        else if (this.#controls?.restart && !this.#confirmation && !this.#restarting) {
            void this.#confirmRestart(this.#controls.restart);
        }
    }
    async #confirmRestart(request) {
        const question = new AbortController();
        this.#confirmation = question;
        try {
            const agreed = await this.present.confirm('Restart ComfyUI?', 'Restarting stops running jobs. Close any other windows using this backend first. This workspace stays open.', 'Restart ComfyUI', question.signal);
            if (agreed && !question.signal.aborted && this.#controls?.restart === request) {
                this.#restarting = true;
                this.#deadline = setTimeout(() => {
                    this.#deadline = null;
                    this.#restarting = false;
                    this.present.toast('warn', 'ComfyUI has not stopped', 'Close any other windows using this backend and try again.');
                }, 15000);
                if (!request()) {
                    this.#cancelDeadline();
                    this.#restarting = false;
                    this.present.toast('warn', 'Could not request restart', 'Try again from the application menu.');
                }
            }
        }
        catch (error) {
            this.present.report(error);
        }
        finally {
            if (this.#confirmation === question)
                this.#confirmation = null;
        }
    }
    /** Hear the backend's newest state from the host. */
    state(state, retry, controls) {
        this.#cancelDeadline();
        this.#confirmation?.abort();
        this.#confirmation = null;
        this.#controls = state.status === 'running' ? controls : null;
        this.#retry = state.status === 'retry-ready' ? retry : null;
        switch (state.status) {
            case 'running':
                this.#restarting = false;
                this.#stand(null);
                if (this.#down)
                    this.present.toast('success', 'ComfyUI is running again', '');
                this.#down = false;
                return;
            case 'stopped':
                if (this.#restarting) {
                    this.#down = true;
                    return;
                }
                if (!this.#down)
                    this.#stand(this.present.standingToast('warn', STOPPED, 'It cannot be restarted yet.'));
                this.#down = true;
                return;
            case 'retrying':
                this.#restarting = false;
                this.#stand(null);
                this.#down = true;
                this.present.toast('info', 'Restarting ComfyUI…', '');
                return;
            case 'retry-ready':
                if (this.#restarting) {
                    this.#restarting = false;
                    this.restart();
                    return;
                }
                this.#down = true;
                if (this.#asked === state.revision)
                    return;
                this.#asked = state.revision;
                void this.#offer(state.revision);
        }
    }
    /** Withdraw what stood for the earlier state and remember what stands now. */
    #stand(withdraw) {
        const earlier = this.#withdraw;
        this.#withdraw = withdraw;
        earlier?.();
    }
    async #offer(revision) {
        const question = new AbortController();
        const withdraw = () => question.abort();
        this.#stand(withdraw);
        try {
            const agreed = await this.present.confirm(STOPPED, 'ComfyUI is not running, so nothing can be generated until it starts again.', 'Restart ComfyUI', question.signal);
            // An answered question no longer stands.
            if (this.#withdraw === withdraw)
                this.#withdraw = null;
            // The state may have moved on while the question was open.
            if (question.signal.aborted || this.#asked !== revision || !this.#retry)
                return;
            if (agreed)
                this.restart();
            else
                this.#stand(this.present.standingToast('warn', STOPPED, 'Choose Restart ComfyUI in the application menu when you want it back.'));
        }
        catch (error) {
            this.present.report(error);
        }
    }
}
