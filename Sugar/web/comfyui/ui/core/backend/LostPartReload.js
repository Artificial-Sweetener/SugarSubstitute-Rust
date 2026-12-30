/**
 * Follow what the page lost and when ComfyUI is back.
 *
 * A part that did not arrive leaves an error in place of a field and is never asked for again, so
 * only a new page has it. The page is loaded again once its connection has returned and the host
 * offers it. A part missing from a page that never lost its connection is not coming with another
 * page either, so it asks for none.
 */
export class LostPartReload {
    #lost = false;
    #returned = false;
    #connected = true;
    #reload = null;
    /** A part the page asked for did not arrive. */
    lost() {
        this.#lost = true;
        this.#settle();
    }
    /** The page lost its connection to ComfyUI or has it again. */
    connection(connected) {
        this.#connected = connected;
        this.#returned ||= connected;
        this.#settle();
    }
    /** Take the reload the host offers for its current ComfyUI; it offers none while that is away. */
    state(_state, _retry, controls) {
        this.#reload = controls.reload;
        this.#settle();
    }
    /** The host is gone and with it what it offered. */
    disconnected() {
        this.#reload = null;
    }
    /** Ask once per offer. One the host could not take now is kept for the next change. */
    #settle() {
        if (this.#lost && this.#returned && this.#connected && this.#reload?.())
            this.#reload = null;
    }
}
