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
  return query.trim().replaceAll("\\", "/").toLocaleLowerCase().split(/\s+/).filter(Boolean);
}
function modelMatchesSearch(item, query) {
  const text = modelSearchFields(item).join(" ").replaceAll("\\", "/").toLocaleLowerCase();
  return modelSearchTerms(query).every((term) => text.includes(term));
}
function filterModelChoices(items, query, folder) {
  return items.filter(
    (item) => (folder === "" || item.folder === folder || item.folder.startsWith(`${folder}/`)) && modelMatchesSearch(item, query)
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
  filterModelChoices,
  modelChoiceFolders
};
