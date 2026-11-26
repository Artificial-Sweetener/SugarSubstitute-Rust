// integrations/shared/CanvasRendererValidation.generated.ts
function isRecord(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function isCanvasRendererChoice(value) {
  return isRecord(value) && Object.keys(value).length === 2 && Object.hasOwn(value, "value") && typeof value["value"] === "string" && value["value"].length <= 64 && Object.hasOwn(value, "name") && typeof value["name"] === "string" && value["name"].length <= 128;
}
function isCanvasRendererStateMessage(value) {
  return isRecord(value) && Object.keys(value).length === 8 && Object.hasOwn(value, "protocol") && value["protocol"] === "sugarcubes.canvas-renderer" && Object.hasOwn(value, "version") && value["version"] === 1 && Object.hasOwn(value, "session") && typeof value["session"] === "string" && value["session"].length <= 80 && new RegExp("^[a-zA-Z0-9-]{16,80}$").test(value["session"]) && Object.hasOwn(value, "type") && value["type"] === "state" && Object.hasOwn(value, "revision") && typeof value["revision"] === "number" && Number.isSafeInteger(value["revision"]) && value["revision"] >= 0 && value["revision"] <= 9007199254740991 && Object.hasOwn(value, "active") && typeof value["active"] === "string" && value["active"].length <= 64 && Object.hasOwn(value, "fallback") && typeof value["fallback"] === "string" && value["fallback"].length <= 64 && Object.hasOwn(value, "choices") && Array.isArray(value["choices"]) && value["choices"].length <= 33 && value["choices"].every((item) => isCanvasRendererChoice(item));
}
export {
  isCanvasRendererStateMessage
};
