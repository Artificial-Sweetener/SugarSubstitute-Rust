/** Own the sole SugarCubes host queue interaction across workflow lifecycles. */
export class ComfyPromptQueueBridge {
    #api;
    #preflight;
    #transform;
    #prepare;
    #executeDirect;
    #shouldExecuteDirect;
    #observer;
    #expand;
    #installation = null;
    /** Bind one stable host API and one application-level prompt pipeline. */
    constructor(options) {
        this.#api = options.api;
        this.#preflight = options.preflight ?? (() => undefined);
        this.#transform = options.transform;
        this.#prepare = options.prepare ?? ((payload) => payload);
        this.#executeDirect = options.executeDirect ?? null;
        this.#shouldExecuteDirect = options.shouldExecuteDirect ?? (() => true);
        this.#observer = options.observer;
        this.#expand = options.expand ?? (() => null);
    }
    /** Install the bridge exactly once. */
    install() {
        if (this.#installation)
            return;
        const original = this.#api.queuePrompt;
        if (!original)
            throw new TypeError('Comfy queuePrompt is unavailable.');
        /** Queue one prompt; the prompts one submission expands into share `submission`. */
        const queue = async (position, payload, options, submission) => {
            if (!installation.active)
                return await original.call(this.#api, position, payload, options);
            const expanded = submission ? null : this.#expand(payload);
            if (expanded) {
                const shared = {};
                // Comfy's position -1 queues at the front, so front prompts go in reverse to keep order.
                let result = undefined;
                for (const prompt of position === -1 ? [...expanded].reverse() : expanded)
                    result = await queue(position, prompt, options, shared);
                return result;
            }
            let observation = this.#capture(payload);
            if (observation)
                installation.pending.add(observation);
            try {
                const direct = Boolean(this.#executeDirect && this.#shouldExecuteDirect(payload));
                if (direct)
                    this.#preflight();
                payload = this.#prepare(payload, submission);
                const prepared = (preparation) => {
                    if (installation.active &&
                        observation &&
                        !this.#observe('prepared', () => observation?.prepared(preparation.payload, preparation.canvas))) {
                        this.#observe('cancelled', () => observation?.cancelled());
                        installation.pending.delete(observation);
                        observation = null;
                    }
                };
                if (!direct) {
                    const preparation = await this.#transform(payload);
                    payload = preparation.payload;
                    prepared(preparation);
                }
                const result = direct && this.#executeDirect
                    ? await this.#executeDirect(position, payload, options, (prepared) => original.call(this.#api, position, prepared, options), prepared)
                    : await original.call(this.#api, position, payload, options);
                if (installation.active && observation)
                    this.#observe('accepted', () => observation?.accepted(result));
                return result;
            }
            catch (error) {
                if (installation.active && observation)
                    this.#observe('rejected', () => observation?.rejected(error));
                throw error;
            }
            finally {
                if (observation)
                    installation.pending.delete(observation);
            }
        };
        const installation = {
            active: true,
            original,
            pending: new Set(),
            wrapper: (position, payload, options) => queue(position, payload, options),
        };
        this.#api.queuePrompt = installation.wrapper;
        this.#installation = installation;
    }
    /** Restore the host queue only while this bridge remains its current owner. */
    dispose() {
        const installation = this.#installation;
        if (!installation)
            return;
        installation.active = false;
        if (this.#api.queuePrompt === installation.wrapper)
            this.#api.queuePrompt = installation.original;
        for (const observation of installation.pending)
            this.#observe('cancelled', () => observation.cancelled());
        installation.pending.clear();
        this.#installation = null;
    }
    /** Capture before the asynchronous pipeline without allowing metadata to fail execution. */
    #capture(payload) {
        try {
            return this.#observer?.capture(payload) ?? null;
        }
        catch (error) {
            this.#report('capture', error);
            return null;
        }
    }
    /** Contain diagnostic failures while retaining the original host result or exception. */
    #observe(stage, observe) {
        try {
            observe();
            return true;
        }
        catch (error) {
            this.#report(stage, error);
            return false;
        }
    }
    /** Report original observation causes with the precise submission stage. */
    #report(stage, error) {
        this.#observer?.logger.error('SugarCubes prompt submission observation failed.', {
            stage,
            error,
        });
    }
}
