/** Follow one prompt from its hand-over to exactly one outcome. */
export class ObservedPrompt {
    observer;
    #observation = null;
    /** Capture before anything can await. */
    constructor(observer, payload) {
        this.observer = observer;
        this.#contain('capture', () => {
            this.#observation = observer?.capture(payload) ?? null;
        });
    }
    /** Name what is about to be sent; a prompt that cannot be described is followed no further. */
    prepared({ payload, canvas }) {
        if (!this.#contain('prepared', () => this.#observation?.prepared(payload, canvas)))
            this.cancelled();
    }
    accepted(response) {
        this.#settle('accepted', (observation) => observation.accepted(response));
    }
    rejected(error) {
        this.#settle('rejected', (observation) => observation.rejected(error));
    }
    cancelled() {
        this.#settle('cancelled', (observation) => observation.cancelled());
    }
    /** Report the first outcome alone. */
    #settle(stage, report) {
        const observation = this.#observation;
        this.#observation = null;
        if (observation)
            this.#contain(stage, () => report(observation));
    }
    /** Log a reporting failure with its stage and carry on. */
    #contain(stage, report) {
        try {
            report();
            return true;
        }
        catch (error) {
            this.observer?.logger.error('SugarCubes prompt submission observation failed.', {
                stage,
                error,
            });
            return false;
        }
    }
}
