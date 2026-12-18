import {
  ModelPickerField
} from "./chunk-BZAUD556.js";
import "./chunk-WZLU2PBC.js";
import "./chunk-CI2MOCNF.js";
import "./chunk-ST7BNC5U.js";
import "./chunk-IAY45J62.js";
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

// frontend/comfyui/ui/model_library/vue/ModelPickerVueRuntime.ts
import { ModelDetectorDialog } from "../ModelDetectorDialog.js";
var mountIdentity = 0;
function mountModelPicker(element, binding, initialItems, actions = null, feedback = null, updates = null, detectors = null, outputs = null, compatibility = null, session = null) {
  const items = shallowRef(initialItems);
  const discoveryAction = shallowRef(null);
  let contextEntries = () => [];
  const app = createApp({
    render: () => h(ModelPickerField, {
      binding,
      items: items.value,
      actions,
      feedback,
      updates,
      detectors,
      outputs,
      detectorDialog: detectors ? (item) => new ModelDetectorDialog(document, item, detectors) : null,
      compatibility,
      session,
      discoveryAction: discoveryAction.value,
      onContextReady: (read) => {
        contextEntries = read;
      }
    })
  });
  const prioritize = actions?.prioritize?.bind(actions);
  if (prioritize)
    app.provide(shownModels, (shown) => {
      void prioritize(shown).catch(() => void 0);
    });
  app.config.idPrefix = `sc-model-${String(++mountIdentity)}`;
  app.mount(element);
  return {
    contextEntries: () => contextEntries(),
    update: (value) => {
      items.value = value;
    },
    dispose: () => app.unmount(),
    updateDiscovery: (action) => {
      discoveryAction.value = action;
    }
  };
}
export {
  mountModelPicker
};
