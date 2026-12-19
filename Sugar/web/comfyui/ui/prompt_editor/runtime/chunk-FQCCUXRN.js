// frontend/comfyui/ui/model_library/ModelCompatibility.ts
function modelCompatibility(item, context) {
  const traits = item.traits;
  const localArchitecture = item.architecture?.base;
  if (traits?.conflict && (item.kind !== "loras" || !localArchitecture)) return "unknown";
  if (item.id.startsWith("literal:") && !item.relativePath.includes(".")) return "full";
  const architecture = localArchitecture || traits?.architecture || "";
  if (context.architecture && architecture && architecture !== context.architecture)
    return "incompatible";
  if (context.addon) {
    const support = traits?.compatibleTargets.find(
      (target) => target.family === context.family
    )?.support;
    if (support) return support;
    if (context.family && traits?.family) return "incompatible";
    if (context.architecture && architecture === context.architecture) {
      return context.family && architecture === "SDXL" ? "architecture" : "full";
    }
    return "unknown";
  }
  if (context.architecture && !architecture) return "unknown";
  if (context.family && !traits?.family) return "unknown";
  if (context.family && traits?.family !== context.family) return "incompatible";
  return "full";
}
function orderCompatibleModels(items, context, model) {
  if (!context) return items;
  const matched = [];
  const familyUnknown = [];
  for (const item of items) {
    const entry = model(item);
    if (!entry) continue;
    const decision = modelCompatibility(entry, context);
    if (decision === "architecture") familyUnknown.push(item);
    else if (decision === "full" || decision === "partial") matched.push(item);
  }
  return [...matched, ...familyUnknown];
}

// frontend/comfyui/ui/prompt_editor/runtime/PromptCompletionCatalog.ts
var PROMPT_LIBRARY_REVISION = "library";
var PromptCompletionCatalog = class {
  /** `filtering` is the person's live setting; `readCompatibility` is the host lookup it guards. */
  constructor(filtering = () => false, readCompatibility = () => null) {
    this.filtering = filtering;
    this.readCompatibility = readCompatibility;
  }
  #current = null;
  #held = null;
  #model = () => null;
  #compatibility = null;
  /** Read the prompt's compatibility from the host again each time `editor` takes focus. */
  followFocus(editor) {
    editor.addEventListener("focusin", () => {
      this.#compatibility = null;
    });
  }
  /** Change editor configuration only when the catalog's authority changes. */
  present(editor, catalog, model) {
    const previous = this.#held;
    const completion = this.follow(catalog, model);
    if (previous === completion) editor.refreshLoraCompletions();
    else editor.setLoraCompletionCatalog(completion);
  }
  /** Search `next` from now on; the returned catalog is the same object unless authority changed. */
  follow(next, model) {
    if (model) this.#model = model;
    this.#current = next;
    this.#compatibility = null;
    if (!next) this.#held = null;
    else if (this.#held?.authoritative !== next.authoritative)
      this.#held = Object.freeze({
        revision: PROMPT_LIBRARY_REVISION,
        authoritative: next.authoritative,
        ...next.searchAsync ? {
          searchAsync: async (query, current) => {
            const source = this.#current;
            const rows = await source?.searchAsync?.(query, current);
            if (!current() || source !== this.#current || !rows) return [];
            return orderCompatibleModels(
              rows,
              this.#context(),
              (row) => this.#model(row.item.model.backendValue)
            );
          }
        } : {},
        search: (query) => orderCompatibleModels(
          this.#current?.search(query) ?? [],
          this.#context(),
          (row) => this.#model(row.item.model.backendValue)
        )
      });
    return this.#held;
  }
  #context() {
    if (!this.filtering()) return null;
    return (this.#compatibility ??= { context: this.readCompatibility() }).context;
  }
};

export {
  PROMPT_LIBRARY_REVISION,
  PromptCompletionCatalog
};
