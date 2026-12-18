import {
  prepareWildcardCatalog
} from "../chunk-MYPBRSDA.js";
import {
  csvColumns,
  csvWildcard,
  textCandidates,
  wildcardIdentifier
} from "../chunk-FVVDFQJY.js";
import "../chunk-XBW44YUZ.js";

// frontend/comfyui/ui/wildcards/application/WildcardLibrary.ts
var HEADER_READS = 8;
var WildcardLibrary = class {
  /** Borrow the folder and the product's error reporting. */
  constructor(store, report) {
    this.store = store;
    this.report = report;
  }
  #listeners = /* @__PURE__ */ new Set();
  #columns = /* @__PURE__ */ new Map();
  #runs = /* @__PURE__ */ new WeakMap();
  #files = /* @__PURE__ */ new Map();
  #signature = null;
  #revision = 0;
  #catalog = null;
  #refreshing = null;
  get catalog() {
    return this.#catalog;
  }
  /** Identify the folder state candidates and the catalog were read from. */
  get revision() {
    return String(this.#revision);
  }
  /** The folder's files as last listed, in path order. */
  get files() {
    return [...this.#files.values()];
  }
  subscribe(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  /** Read the folder again; callers arriving during a refresh share it. */
  refresh() {
    this.#refreshing ??= this.#refresh().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }
  /** All prompts expanded from one submission share their file reads, including pending ones. */
  forRun(group) {
    if (!group) return this.#startRun();
    const existing = this.#runs.get(group);
    if (existing) return existing;
    const run = this.#startRun();
    this.#runs.set(group, run);
    return run;
  }
  /** Start with a listing requested after the queue action, even during an editor refresh. */
  async #startRun() {
    if (this.#refreshing) await this.#refreshing;
    await this.refresh();
    const files = this.#files;
    const reads = /* @__PURE__ */ new Map();
    return {
      revision: this.revision,
      candidates: async (form, name) => {
        const file = files.get(key(form === "simple" ? "text" : "csv", wildcardIdentifier(name)));
        if (!file) return null;
        const pending = reads.get(file.path);
        if (pending) return pending;
        const read = this.#read(file);
        reads.set(file.path, read);
        return read;
      }
    };
  }
  /** The canonical name keeps picks independent of spelling and folder location. */
  async #read(file) {
    const { identifier } = file;
    const form = file.kind === "text" ? "simple" : "csv";
    const text = await this.store.read(file.path);
    if (text === null) return { status: "unavailable", form, identifier };
    return form === "simple" ? { status: "ready", form, identifier, sourceId: identifier, lines: textCandidates(text) } : { status: "ready", form, identifier, sourceId: identifier, rows: csvWildcard(text).rows };
  }
  /** List the folder and republish the catalog when any file was added, changed or removed. */
  async #refresh() {
    let listed;
    try {
      listed = await this.store.list();
    } catch (error) {
      this.report(error);
      if (this.#signature !== null || !this.#catalog) {
        this.#signature = null;
        this.#files = /* @__PURE__ */ new Map();
        this.#publish(
          prepareWildcardCatalog({ status: "unavailable", revision: String(++this.#revision) })
        );
      }
      return;
    }
    const files = [...listed].sort(
      (left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0
    );
    const signature = JSON.stringify(files.map((file) => [file.path, file.stamp]));
    if (signature === this.#signature) return;
    const index = /* @__PURE__ */ new Map();
    for (const file of files) {
      const name = key(file.kind, file.identifier);
      if (!index.has(name)) index.set(name, file);
    }
    const current = new Map([...index.values()].map((file) => [file.path, file.stamp]));
    for (const [path, entry] of this.#columns)
      if (current.get(path) !== entry.stamp) this.#columns.delete(path);
    const csv = [...index.values()].filter((file) => file.kind === "csv");
    for (let start = 0; start < csv.length; start += HEADER_READS)
      await Promise.all(csv.slice(start, start + HEADER_READS).map((file) => this.#header(file)));
    let catalog;
    try {
      catalog = prepareWildcardCatalog({
        status: "ready",
        revision: String(this.#revision + 1),
        textIdentifiers: [...index.values()].filter((file) => file.kind === "text").map((file) => file.identifier),
        csvSources: csv.flatMap((file) => {
          const columns = this.#columns.get(file.path)?.columns;
          return columns?.length ? [{ identifier: file.identifier, columns }] : [];
        })
      });
    } catch (error) {
      this.report(error);
      return;
    }
    this.#revision++;
    this.#signature = signature;
    this.#files = index;
    this.#publish(catalog);
  }
  /** Read one changed CSV file's header; an unreadable file offers no columns. */
  async #header(file) {
    if (this.#columns.get(file.path)?.stamp === file.stamp) return;
    let columns = [];
    try {
      const text = await this.store.read(file.path);
      if (text !== null) columns = csvColumns(text);
    } catch (error) {
      this.report(error);
    }
    this.#columns.set(file.path, { stamp: file.stamp, columns });
  }
  /** Install a catalog and tell every editor following it. */
  #publish(catalog) {
    this.#catalog = catalog;
    for (const listener of this.#listeners) listener();
  }
};
function key(kind, identifier) {
  return kind + ":" + identifier;
}
export {
  WildcardLibrary
};
