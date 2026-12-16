import {
  ModelPickerWall
} from "./chunk-6HTM6UNO.js";
import {
  shownModels
} from "./chunk-HP45EZMK.js";
import "./chunk-A7RKHMCH.js";
import "./chunk-2SQLZILX.js";
import {
  modelWallNeighbor
} from "./chunk-7ECUN2KM.js";
import "./chunk-QBK6AEYB.js";
import "./chunk-5LUG4ZB5.js";
import "./chunk-BYXBJQAS.js";
import "./chunk-R7OAG443.js";
import "./chunk-WRELBXWZ.js";
import "./chunk-B7ST4H4O.js";
import "./chunk-ZA2JOTCW.js";
import {
  createApp,
  h,
  shallowRef
} from "./chunk-X4RPKKVO.js";

// frontend/comfyui/ui/model_library/vue/ModelGalleryVueRuntime.ts
var mountIdentity = 0;
function mountModelGallery(element, events, shown = null) {
  const items = shallowRef([]);
  const active = shallowRef(0);
  const activeId = shallowRef("");
  let width = 540;
  const identity = `sc-model-gallery-${String(++mountIdentity)}`;
  const app = createApp({
    render: () => h(ModelPickerWall, {
      items: items.value,
      selected: "",
      active: active.value,
      activeId: activeId.value,
      optionPrefix: identity,
      onActivate: (value) => {
        const index = items.value.findIndex((item) => item.value === value);
        if (index >= 0) events.activate(index);
      },
      onGeometry: (measured) => {
        width = measured;
      },
      onContext: (item, event) => events.context?.(item, event)
    })
  });
  app.config.idPrefix = identity;
  if (shown) app.provide(shownModels, shown);
  app.mount(element);
  return {
    update: (next, current, id) => {
      activeId.value = id ?? "";
      items.value = next;
      active.value = current;
    },
    neighbor: (current, key) => modelWallNeighbor(items.value, width, current, key),
    dispose: () => app.unmount()
  };
}
export {
  mountModelGallery
};
