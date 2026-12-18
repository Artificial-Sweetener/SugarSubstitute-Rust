import {
  ModelDiscoveryGallery
} from "./chunk-MRZFXWIN.js";
import "./chunk-K5NPQDZ5.js";
import "./chunk-2WGRSSCB.js";
import "./chunk-RYWNFKNS.js";
import "./chunk-EMFYLHZK.js";
import "./chunk-IAY45J62.js";
import "./chunk-LK3OSRMZ.js";
import "./chunk-HTSBI3KE.js";
import "./chunk-JHNSMEGN.js";
import "./chunk-BYXBJQAS.js";
import "./chunk-WRELBXWZ.js";
import "./chunk-B7ST4H4O.js";
import {
  createApp,
  h,
  shallowRef
} from "./chunk-X4RPKKVO.js";

// frontend/comfyui/ui/model_library/vue/ModelDiscoveryVueRuntime.ts
function mountModelDiscoveryView(element, initial, actions) {
  const state = shallowRef(initial);
  const app = createApp({
    render: () => h(ModelDiscoveryGallery, { state: state.value, actions })
  });
  app.mount(element);
  return {
    update: (next) => {
      state.value = next;
    },
    dispose: () => app.unmount()
  };
}
export {
  mountModelDiscoveryView
};
