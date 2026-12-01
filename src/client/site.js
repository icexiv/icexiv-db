// Explicit document context: never derive data/SDK addresses from a bundled
// module URL (/_astro/…) or from whichever catalog the header happens to search.
export function siteRoot() {
  return new URL(document.documentElement.dataset.siteRoot, document.baseURI);
}
export function itemIndex() {
  return new URL(document.documentElement.dataset.itemIndex, document.baseURI);
}
