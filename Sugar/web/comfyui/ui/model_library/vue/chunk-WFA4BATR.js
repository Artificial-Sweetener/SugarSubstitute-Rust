import {
  onBeforeUnmount,
  shallowRef,
  watch
} from "./chunk-OJTDXCRK.js";

// frontend/comfyui/ui/model_library/vue/ModelImage.ts
import { ModelImagePresentation } from "../ModelImagePresentation.js";
function useModelImage(url, record = url) {
  const drawn = shallowRef(0);
  const presentation = new ModelImagePresentation(() => {
    drawn.value++;
  });
  watch([url, record], ([wanted, from]) => presentation.show(wanted, from), {
    immediate: true,
    flush: "sync"
  });
  onBeforeUnmount(() => presentation.dispose());
  return () => {
    void drawn.value;
    return {
      url: presentation.shown,
      loading: presentation.loading,
      unavailable: presentation.unavailable
    };
  };
}

export {
  useModelImage
};
