import {
  ModelChooser
} from "./chunk-4CT4JLR7.js";
import "./chunk-BISKQGAQ.js";
import "./chunk-AKDLJ2OO.js";
import "./chunk-5NSVLCDJ.js";
import "./chunk-GAH7HQT2.js";
import "./chunk-HTSBI3KE.js";
import "./chunk-JHNSMEGN.js";
import "./chunk-6HTM6UNO.js";
import {
  shownModels
} from "./chunk-HP45EZMK.js";
import "./chunk-A7RKHMCH.js";
import "./chunk-2SQLZILX.js";
import "./chunk-GA7USUTP.js";
import "./chunk-IZI36BMH.js";
import "./chunk-7ECUN2KM.js";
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

// frontend/comfyui/ui/model_library/vue/ModelChooserVueRuntime.ts
var mountIdentity = 0;
function openModelChooser(document, request, settled) {
  const container = document.createElement("div");
  document.body.append(container);
  let open = true;
  const items = shallowRef(request.items.current());
  const unwatch = request.items.watch(() => {
    items.value = request.items.current();
  });
  const settle = (item) => {
    if (!open) return;
    open = false;
    unwatch();
    app.unmount();
    container.remove();
    settled(item);
  };
  const app = createApp({
    render: () => h(ModelChooser, {
      ...request,
      items: items.value,
      compatibility: request.compatibility?.() ?? null,
      onChoose: (item) => settle(item),
      onDismiss: () => settle(null)
    })
  });
  app.config.idPrefix = `sc-model-chooser-${String(++mountIdentity)}`;
  if (request.shown) app.provide(shownModels, request.shown);
  app.mount(container);
  return {
    popup: container.querySelector(".sc-model-popup"),
    dismiss: () => settle(null)
  };
}
export {
  openModelChooser
};
