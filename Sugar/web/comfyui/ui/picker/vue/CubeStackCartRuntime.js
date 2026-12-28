import {
  CubeStackCart
} from "../../chunk-SFP2UCBW.js";
import "../../chunk-6DJIPVUI.js";
import "../../chunk-GB44H652.js";
import "../../chunk-MB2FTWEA.js";
import "../../chunk-RURRSIT4.js";
import "../../chunk-BKKAEY4X.js";
import "../../chunk-BXENAP5F.js";
import "../../chunk-RDYDVLT5.js";
import "../../chunk-MGNQRLBB.js";
import {
  createApp,
  h,
  shallowRef
} from "../../chunk-ZMBAFDHL.js";

// frontend/comfyui/ui/picker/vue/CubeStackCartRuntime.ts
function mountCubeStackCart(element, initial, actions) {
  const state = shallowRef(initial);
  const app = createApp({ render: () => h(CubeStackCart, { state: state.value, actions }) });
  app.mount(element);
  return {
    update: (next) => {
      state.value = next;
    },
    dispose: () => app.unmount(),
    focusSearch: () => element.querySelector(".sc-cube-stack-cart__search")?.focus()
  };
}
export {
  mountCubeStackCart
};
