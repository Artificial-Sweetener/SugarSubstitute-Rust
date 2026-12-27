// frontend/comfyui/ui/prompt_editor/runtime/PromptGestures.ts
import { containMenuGesture } from "../../menus/MenuDispatcher.js";
var TYPING_AND_POINTING = ["keydown", "keyup", "pointerdown", "wheel"];
function containPromptGestures(editor) {
  for (const type of TYPING_AND_POINTING)
    editor.addEventListener(type, (event) => event.stopPropagation());
  containMenuGesture(editor);
}

export {
  containPromptGestures
};
