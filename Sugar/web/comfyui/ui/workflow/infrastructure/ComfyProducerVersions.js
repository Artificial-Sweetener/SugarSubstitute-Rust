const UNKNOWN = 'Unavailable';
/** The loaded page keeps both for its whole life, so ComfyUI is asked until it answered once. */
export class ComfyProducerVersions {
    frontend;
    information;
    #sugarcubes = UNKNOWN;
    constructor(frontend, information) {
        this.frontend = frontend;
        this.information = information;
    }
    async read() {
        if (this.#sugarcubes === UNKNOWN) {
            const { components } = await this.information.load();
            const own = components.find((component) => component.name === 'SugarCubes');
            this.#sugarcubes = own?.version ?? UNKNOWN;
        }
        const frontend = this.frontend();
        return {
            frontend: typeof frontend === 'string' && frontend.length ? frontend : UNKNOWN,
            sugarcubes: this.#sugarcubes,
        };
    }
}
