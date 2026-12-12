import {
  ModelPickerField
} from "./chunk-ROLX4UKH.js";
import "./chunk-DGJTEEOR.js";
import "./chunk-R4ICCR2P.js";
import "./chunk-73DOFFOF.js";
import "./chunk-IAY45J62.js";
import "./chunk-BISKQGAQ.js";
import "./chunk-53KVZK4G.js";
import "./chunk-FW25XVOZ.js";
import "./chunk-2WMWUCGK.js";
import "./chunk-CX6HVFIQ.js";
import "./chunk-W3WKORZN.js";
import "./chunk-HATODTL4.js";
import {
  shownModels
} from "./chunk-HP45EZMK.js";
import "./chunk-24KN4YT3.js";
import "./chunk-P6VGNXE5.js";
import "./chunk-PB634YG5.js";
import "./chunk-SS4VQAJO.js";
import "./chunk-7ECUN2KM.js";
import "./chunk-QBK6AEYB.js";
import "./chunk-5LUG4ZB5.js";
import "./chunk-BYXBJQAS.js";
import "./chunk-UCYL4Q73.js";
import "./chunk-WFA4BATR.js";
import "./chunk-W2YTYCO4.js";
import "./chunk-FGK24KN5.js";
import {
  createApp,
  h,
  shallowRef
} from "./chunk-OJTDXCRK.js";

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
