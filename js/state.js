// Shared state for the four tabs and a tiny event bus ("models", "settings", "photos", "tab").

// Cost defaults, editable on the "List a pet" tab.
// Food: SPCA Selangor CSR document, RM 30 feeds three dogs for three days, so RM 30 / 9 = RM 3.33 per pet-day
// (https://www.spca.org.my/wp-content/uploads/2024/03/CSR-@-SPCA-Selangor.pdf).
// Vet items: https://www.spca.org.my/what-we-do/spay-neuter/
export const DEFAULT_SETTINGS = Object.freeze({ daily: 3.33, vax: 50, sterDog: 180, sterCat: 120 });

export const state = {
  models: null,      // { reg, cls, meta, bytes } once loaded
  modelError: null,  // Error if loading failed
  settings: { ...DEFAULT_SETTINGS },
  photos: [],        // [{ id, n, file, url, status, appeal, emb, ms, error }], kept in this tab only
  coverId: null,     // id of the photo marked as the cover; null means the first photo
};

const subs = new Map();

export function on(evt, fn) {
  if (!subs.has(evt)) subs.set(evt, new Set());
  subs.get(evt).add(fn);
  return () => subs.get(evt).delete(fn);
}

export function emit(evt, data) {
  for (const fn of subs.get(evt) || []) fn(data);
}
