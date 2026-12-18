import {
  filterModelChoices
} from "./chunk-IZI36BMH.js";
import {
  modelWallNeighbor
} from "./chunk-7ECUN2KM.js";
import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch
} from "./chunk-X4RPKKVO.js";

// frontend/comfyui/ui/model_library/ModelPickerCompletion.ts
function modelChoiceCompletion(item, query) {
  if (!item) return null;
  const path = (item.relativePath.trim() || item.value.trim()).replaceAll("\\", "/");
  const stripped = path.replace(/\.(?:safetensors|ckpt|pt)$/i, "");
  const filename = stripped.split("/").at(-1) ?? stripped;
  const normalized = query.toLocaleLowerCase();
  const hasSeparator = /[\\/]/.test(query);
  if (hasSeparator && stripped.toLocaleLowerCase().startsWith(normalized.replaceAll("\\", "/"))) {
    const candidate = query.includes("\\") && !query.includes("/") ? stripped.replaceAll("/", "\\") : stripped;
    return completion(candidate.slice(query.length), query);
  }
  if (filename.toLocaleLowerCase().startsWith(normalized))
    return completion(filename.slice(query.length), query);
  if (!hasSeparator && query.trim().length > 0) {
    const start = filename.toLocaleLowerCase().indexOf(normalized);
    if (start > 0) return completion(filename.slice(start + query.length), query);
  }
  const friendly = [item.title.trim(), item.version.trim()].filter(Boolean).join(" - ");
  if (friendly.toLocaleLowerCase().startsWith(normalized))
    return completion(friendly.slice(query.length), query);
  return filename ? { suffix: ` \u2192 ${filename}`, text: filename } : null;
}
function completion(suffix, query) {
  return suffix ? { suffix, text: query + suffix } : null;
}

// frontend/comfyui/ui/model_library/vue/ModelBrowsing.ts
var WALL_KEYS = /* @__PURE__ */ new Set(["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End"]);
function useModelBrowsing(items, surface, service) {
  const query = ref("");
  const folder = ref("");
  const active = ref(0);
  const wallWidth = ref(540);
  const choices = computed(items);
  const browse = computed(() => service?.browser(surface, choices.value));
  const pending = ref(false);
  const matches = shallowRef([]);
  const navigable = computed(() => query.value ? matches.value : choices.value);
  const visible = computed(
    () => folder.value ? navigable.value.filter(
      (item) => item.folder === folder.value || item.folder.startsWith(folder.value + "/")
    ) : navigable.value
  );
  let generation = 0;
  let deferred = [];
  let preserve;
  onScopeDispose(() => {
    generation++;
    deferred = [];
  });
  watch(
    [choices, query],
    ([next, text], [before, prior]) => {
      const token = ++generation;
      if (text !== prior) deferred = [];
      const selected = preserve ?? (text === prior ? (prior ? matches.value : before).filter(
        (item) => !folder.value || item.folder === folder.value || item.folder.startsWith(folder.value + "/")
      )[active.value]?.value : void 0);
      preserve = void 0;
      if (next !== before && folder.value && !next.some(
        (item) => item.folder === folder.value || item.folder.startsWith(folder.value + "/")
      ))
        folder.value = "";
      const publish = (result) => {
        if (token !== generation) return;
        matches.value = result;
        const index = selected === void 0 ? -1 : visible.value.findIndex((item) => item.value === selected);
        active.value = index < 0 ? Math.max(0, Math.min(active.value, visible.value.length - 1)) : index;
        pending.value = false;
        const actions = deferred;
        deferred = [];
        for (const action of actions) action();
      };
      if (!text) {
        publish([]);
        return;
      }
      const search = browse.value;
      if (!search || typeof Worker === "undefined") {
        publish(filterModelChoices(next, text, ""));
        return;
      }
      pending.value = true;
      void search(text, () => token === generation).then(publish);
    },
    { flush: "sync" }
  );
  const completion2 = computed(
    () => pending.value ? null : modelChoiceCompletion(visible.value[active.value], query.value)
  );
  const ready = (action) => {
    if (pending.value) deferred.push(action);
    else action();
  };
  const complete = () => {
    if (pending.value) {
      ready(() => complete());
      return true;
    }
    const accepted = completion2.value;
    if (!accepted) return false;
    preserve = visible.value[active.value]?.value;
    query.value = accepted.text;
    return true;
  };
  return {
    pending,
    accept(select) {
      ready(() => {
        const item = visible.value[active.value];
        if (item) select(item);
      });
    },
    query,
    folder,
    active,
    wallWidth,
    /** Models matching the search inside the open folder, in wall order. */
    visible,
    /** Models matching the search in every folder, from which the folder strip is built. */
    navigable,
    /** The display-only completion of the search text against the current model. */
    completion: completion2,
    /** Start at the root with no search, on the model with this value when it is shown. */
    restart(current = "") {
      query.value = "";
      folder.value = "";
      active.value = Math.max(
        0,
        visible.value.findIndex((item) => item.value === current)
      );
    },
    /** Replace the search text and return to the first match. */
    search(text) {
      query.value = text;
      active.value = 0;
    },
    /** Open one folder and return to its first model. */
    open(path) {
      folder.value = path;
      active.value = 0;
    },
    /** Extend the search to its completion, keeping the same model current. */
    complete,
    /** Move the current tile for one wall key; other keys are not handled. */
    move(key) {
      if (!WALL_KEYS.has(key)) return false;
      ready(() => {
        active.value = modelWallNeighbor(visible.value, wallWidth.value, active.value, key);
      });
      return true;
    }
  };
}

export {
  useModelBrowsing
};
