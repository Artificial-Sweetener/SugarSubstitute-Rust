import {
  spellcheckSessionFor
} from "./chunk-X7PWSW56.js";
import {
  openTagCatalog,
  readPackedTagCatalog
} from "./chunk-L7Y4VI3F.js";

// frontend/comfyui/ui/prompt_editor/runtime/BundledPromptTags.ts
var BUNDLED_REVISION = "sha256:38a5b8d1ff959d927d47423191575ea1281ee0c5e1a77e5773967ca1dfab5f82";
var PromptTagCatalogs = class {
  #newest = null;
  #preparing = null;
  #ready = /* @__PURE__ */ new Set();
  #prepare;
  /** Prepare catalogs through `prepare`. */
  constructor(prepare) {
    this.#prepare = prepare;
  }
  /**
   * The catalog of `lists`, or the newest one prepared while that one is still being prepared.
   *
   * Null until a first catalog exists. When the answer is not yet the catalog of `lists`, `ready`
   * runs once it is, and `report` hears why if it cannot be prepared.
   */
  catalog(lists, ready, report) {
    if (this.#newest?.lists === lists) return this.#newest.catalog;
    this.#ready.add(ready);
    this.#request(lists, report);
    return this.#newest?.catalog ?? null;
  }
  /**
   * Wait until an editor can mount with a catalog: the page has one, or the preparation that
   * would give it one has ended. An editor mounted after a failure that `report` heard has no
   * tag completion, and takes the catalog if a later preparation succeeds.
   */
  async prepared(lists, report) {
    if (this.#newest) return;
    await this.#request(lists, report).settled;
  }
  /** Start preparing `lists` unless it is already being prepared. */
  #request(lists, report) {
    if (this.#preparing?.lists === lists) return this.#preparing;
    let settle = () => void 0;
    const preparing = {
      lists,
      settled: new Promise((resolve) => {
        settle = resolve;
      })
    };
    this.#preparing = preparing;
    void this.#prepareFor(preparing, report).finally(settle);
    return preparing;
  }
  /** Prepare the catalog of one lists revision; a newer request supersedes it. */
  async #prepareFor(preparing, report) {
    const { lists } = preparing;
    try {
      const packed = readPackedTagCatalog(
        await this.#prepare(
          {
            revision: lists ? `${BUNDLED_REVISION}:lists:${lists.revision}` : BUNDLED_REVISION,
            custom: lists?.custom ?? [],
            censored: lists?.censored ?? []
          },
          report
        )
      );
      if (this.#preparing !== preparing) return;
      this.#newest = { lists, catalog: openTagCatalog(packed) };
    } catch (cause) {
      if (this.#preparing === preparing) report(cause);
      return;
    } finally {
      if (this.#preparing === preparing) this.#preparing = null;
    }
    const ready = [...this.#ready];
    this.#ready.clear();
    for (const listener of ready) listener();
  }
};
function prepareInWorker(request) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./PromptTagCatalogWorker.js", import.meta.url), {
      type: "module",
      name: "SugarCubes prompt tags"
    });
    const settle = (finish) => {
      worker.terminate();
      finish();
    };
    worker.addEventListener("message", (event) => settle(() => resolve(event.data)));
    worker.addEventListener(
      "messageerror",
      () => settle(() => reject(new Error("The prompt tag worker sent an unreadable catalog.")))
    );
    worker.addEventListener(
      "error",
      (event) => settle(() => reject(new Error(event.message || "The prompt tag worker failed.")))
    );
    worker.postMessage(request);
  });
}
async function prepareAwayFromInput(request, report) {
  try {
    return await prepareInWorker(request);
  } catch (cause) {
    report(cause);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { packBundledPromptTags } = await import("./BundledPromptTagSource.js");
    return packBundledPromptTags(request);
  }
}
var promptTagCatalogs = new PromptTagCatalogs(prepareAwayFromInput);
function promptTagsPrepared(lists, report) {
  return promptTagCatalogs.prepared(lists.current(), report);
}
function followPromptTagCatalog(lists, offer, adopt, report, catalogs = promptTagCatalogs) {
  let following = true;
  let adopted = null;
  const current = () => catalogs.catalog(lists.current(), refresh, report);
  function refresh() {
    if (!following) return;
    offer(() => {
      const catalog = following ? current() : null;
      if (catalog && catalog !== adopted) adopt(adopted = catalog);
    });
  }
  adopted = current();
  const unsubscribe = lists.subscribe(refresh);
  return {
    initial: adopted,
    stop: () => {
      following = false;
      unsubscribe();
    }
  };
}
function promptTagConfiguration(catalog, spellcheck) {
  return catalog ? {
    tagCompletionCatalog: catalog,
    tagLexicon: catalog.lexicon,
    spellcheckSession: spellcheckSessionFor(spellcheck)
  } : { tagCompletionCatalog: null, spellcheckSession: null };
}

export {
  PromptTagCatalogs,
  promptTagCatalogs,
  promptTagsPrepared,
  followPromptTagCatalog,
  promptTagConfiguration
};
