// frontend/comfyui/ui/model_library/ModelPickerChoices.ts
function modelSearchFields(item) {
  return [
    item.title,
    item.version,
    item.value,
    ...item.aliases ?? [],
    item.relativePath,
    item.folder,
    item.baseModel,
    item.traits?.familyName ?? "",
    ...item.trainedWords,
    ...item.tags ?? []
  ];
}
function modelSearchTerms(query) {
  return query.trim().replaceAll("\\", "/").toLowerCase().split(/\s+/).filter(Boolean);
}
var projected = /* @__PURE__ */ new WeakMap();
function modelSearchText(item) {
  if (item.searchText !== void 0) return item.searchText;
  let text = projected.get(item);
  if (text === void 0) {
    text = modelSearchFields(item).join(" ").replaceAll("\\", "/").toLowerCase();
    projected.set(item, text);
  }
  return text;
}
function searchTextMatches(text, terms) {
  return terms.every((term) => text.includes(term));
}
function modelInFolder(item, folder) {
  return folder === "" || item.folder === folder || item.folder.startsWith(`${folder}/`);
}
function filterModelChoices(items, query, folder) {
  const terms = modelSearchTerms(query);
  return items.filter(
    (item) => modelInFolder(item, folder) && searchTextMatches(modelSearchText(item), terms)
  );
}
function compareNames(left, right) {
  const folded = left.toLowerCase();
  const other = right.toLowerCase();
  if (folded !== other) return folded < other ? -1 : 1;
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
function modelChoiceFolders(items, folder) {
  const prefix = folder ? `${folder}/` : "";
  const children = /* @__PURE__ */ new Set();
  for (const item of items) {
    if (!item.folder.startsWith(prefix)) continue;
    const child = item.folder.slice(prefix.length).split("/")[0];
    if (child) children.add(`${prefix}${child}`);
  }
  return [...children].sort(compareNames);
}

export {
  modelInFolder,
  filterModelChoices,
  modelChoiceFolders
};
