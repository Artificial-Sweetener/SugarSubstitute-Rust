import {
  shownModels
} from "./chunk-HP45EZMK.js";
import {
  ModelUpdateButton
} from "./chunk-A7RKHMCH.js";
import {
  ModelGalleryTitle
} from "./chunk-2SQLZILX.js";
import {
  MODEL_PICKER_WALL_PROFILE,
  layoutModelGallery,
  visibleModelRows
} from "./chunk-QBK6AEYB.js";
import {
  chooseModelThumbnail
} from "./chunk-5LUG4ZB5.js";
import {
  ModelCatalogImage
} from "./chunk-R7OAG443.js";
import {
  ModelBlankCard
} from "./chunk-ZA2JOTCW.js";
import {
  computed,
  defineComponent,
  h,
  inject,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch
} from "./chunk-X4RPKKVO.js";

// frontend/comfyui/ui/model_library/vue/ModelPickerWall.ts
import { menuBinding } from "../../menus/MenuDispatcher.js";

// frontend/comfyui/ui/model_library/ModelFileLabels.ts
function segments(choice) {
  if (!choice.relativePath) return [];
  return choice.value.replaceAll("\\", "/").split("/").filter(Boolean);
}
function suffix(path, size) {
  return path.slice(-size).join("/").toLowerCase();
}
function modelFileLabels(choices) {
  const paths = /* @__PURE__ */ new Map();
  for (const choice of choices) {
    const parts = segments(choice);
    if (parts.length) paths.set(choice.value, parts);
  }
  const byName = /* @__PURE__ */ new Map();
  for (const parts of paths.values()) {
    const name = suffix(parts, 1);
    byName.set(name, [...byName.get(name) ?? [], parts]);
  }
  const shared = sharedModelNames(choices);
  const labels = /* @__PURE__ */ new Map();
  for (const choice of choices) {
    const { value } = choice;
    const parts = paths.get(value);
    if (!parts || !shared.has(modelChoiceName(choice).toLowerCase())) continue;
    const peers = (byName.get(suffix(parts, 1)) ?? []).filter((peer) => peer !== parts);
    let depth = 1;
    while (depth < parts.length && peers.some((peer) => suffix(peer, depth) === suffix(parts, depth)))
      depth += 1;
    labels.set(value, parts.slice(-depth).join("/"));
  }
  return labels;
}
function modelChoiceName(choice) {
  return [choice.title, choice.version].filter(Boolean).join(" - ");
}
function sharedModelNames(choices) {
  const seen = /* @__PURE__ */ new Set();
  const shared = /* @__PURE__ */ new Set();
  for (const choice of choices) {
    const name = modelChoiceName(choice).toLowerCase();
    if (seen.has(name)) shared.add(name);
    seen.add(name);
  }
  return shared;
}

// frontend/comfyui/ui/model_library/vue/ModelPickerWall.ts
var ModelPickerWall = defineComponent({
  name: "SugarCubesModelPickerWall",
  props: {
    items: { type: Array, required: true },
    /** Every choice the shown items are told apart from; a search shows some of them. */
    labelPeers: {
      type: Array,
      default: null
    },
    selected: { type: String, required: true },
    active: { type: Number, required: true },
    optionPrefix: { type: String, required: true },
    activeId: { type: String, default: "" },
    updateOffers: { type: Array, default: () => [] },
    profile: {
      type: Object,
      default: () => MODEL_PICKER_WALL_PROFILE
    }
  },
  emits: {
    activate: (_value) => true,
    highlight: (_index) => true,
    context: (_item, _event) => true,
    geometry: (_width) => true,
    family: (_item) => true,
    updateContext: (_item, _event) => true
  },
  setup(props, { emit }) {
    const viewport = ref(null);
    const width = ref(540);
    const height = ref(580);
    const scrollTop = ref(0);
    const rows = computed(() => layoutModelGallery(props.items, width.value, props.profile));
    const fileLabels = computed(() => modelFileLabels(props.labelPeers ?? props.items));
    const hovered = ref(null);
    let observer = null;
    onMounted(() => {
      const element = viewport.value;
      if (!element) return;
      const measure = () => {
        if (element.clientWidth > 0) {
          width.value = element.clientWidth;
          emit("geometry", width.value);
        }
        if (element.clientHeight > 0) height.value = element.clientHeight;
      };
      measure();
      observer = new ResizeObserver(measure);
      observer.observe(element);
    });
    onBeforeUnmount(() => observer?.disconnect());
    const shown = inject(shownModels, null);
    let reported = "";
    let settling = null;
    onBeforeUnmount(() => {
      if (settling !== null) clearTimeout(settling);
    });
    watch(
      () => [rows.value, scrollTop.value, height.value, props.items],
      () => {
        if (!shown) return;
        if (settling !== null) clearTimeout(settling);
        settling = setTimeout(() => {
          settling = null;
          const items = visibleModelRows(rows.value, scrollTop.value, height.value).flatMap(
            (row) => row.tiles.flatMap((tile) => props.items[tile.index] ?? [])
          );
          const key = items.map((item) => item.value).join(" ");
          if (key === reported) return;
          reported = key;
          shown(items);
        }, 150);
      },
      { immediate: true }
    );
    watch(
      () => props.items[props.active]?.value,
      () => {
        void nextTick(() => {
          const element = viewport.value;
          const row = rows.value.find(
            (candidate) => candidate.tiles.some((tile) => tile.index === props.active)
          );
          if (!element || !row) return;
          if (row.top < element.scrollTop) element.scrollTop = row.top;
          else if (row.top + row.height > element.scrollTop + height.value)
            element.scrollTop = Math.max(0, row.top + row.height - height.value);
          scrollTop.value = element.scrollTop;
        });
      },
      { immediate: true }
    );
    return () => h(
      "div",
      {
        ref: viewport,
        class: "sc-model-wall-viewport",
        "data-sc-scrollbar-edge": "parent",
        onScroll: (event) => {
          if (event.target instanceof HTMLElement) scrollTop.value = event.target.scrollTop;
        }
      },
      h(
        "div",
        {
          class: "sc-model-wall",
          role: "listbox",
          "aria-label": "Models",
          style: {
            height: `${String((rows.value.at(-1)?.top ?? 0) + (rows.value.at(-1)?.height ?? 0))}px`
          }
        },
        visibleModelRows(rows.value, scrollTop.value, height.value).flatMap(
          (row) => row.tiles.map((tile) => {
            const item = props.items[tile.index];
            if (!item) return null;
            const revealed = hovered.value === item.value && !!item.image?.reveal.length;
            const image = chooseModelThumbnail(
              revealed ? { ...item, thumbnails: item.image?.reveal ?? [] } : item,
              "standard",
              Math.max(tile.width, tile.height) * devicePixelRatio
            );
            const state = item.image?.state ?? "none";
            const file = fileLabels.value.get(item.value) ?? "";
            return h(
              "div",
              {
                key: item.value,
                id: props.activeId && tile.index === props.active ? props.activeId : `${props.optionPrefix}-option-${String(tile.index)}`,
                role: "option",
                tabindex: -1,
                class: [
                  "sc-model-tile",
                  {
                    "sc-model-current": item.value === props.selected,
                    "sc-model-active": tile.index === props.active
                  }
                ],
                "aria-selected": item.value === props.selected,
                "aria-label": [item.title, item.version, file].filter(Boolean).join(", "),
                title: item.relativePath,
                "data-model-value": item.value,
                style: {
                  left: `${String(tile.left)}px`,
                  top: `${String(tile.top)}px`,
                  width: `${String(tile.width)}px`,
                  height: `${String(tile.height)}px`
                },
                onPointerenter: () => {
                  hovered.value = item.value;
                  emit("highlight", tile.index);
                },
                onPointerleave: () => {
                  if (hovered.value === item.value) hovered.value = null;
                },
                onClick: () => emit("activate", item.value),
                ...menuBinding((event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  emit("context", item, event);
                })
              },
              [
                image ? h(ModelCatalogImage, { image, fallback: true }) : h(ModelBlankCard, { state: state === "ready" ? "none" : state }),
                h("span", { class: "sc-model-caption" }, [
                  h(ModelGalleryTitle, {
                    title: item.title,
                    active: tile.index === props.active
                  }),
                  item.version ? h("span", { class: "sc-model-version" }, item.version) : null,
                  file ? h("span", { class: "sc-model-file" }, file) : null
                ]),
                props.updateOffers.some((offer) => offer.modelId === item.id) ? h(ModelUpdateButton, {
                  onOpen: () => emit("family", item),
                  onContext: (event) => emit("updateContext", item, event)
                }) : null
              ]
            );
          })
        )
      )
    );
  }
});

export {
  modelFileLabels,
  modelChoiceName,
  ModelPickerWall
};
