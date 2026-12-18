// frontend/sugarprompt/services/src/text/library-scale.ts
var LARGE_LIBRARY_ROWS = 4096;
function isLargeLibrary(rows) {
  return rows >= LARGE_LIBRARY_ROWS;
}
export {
  LARGE_LIBRARY_ROWS,
  isLargeLibrary
};
