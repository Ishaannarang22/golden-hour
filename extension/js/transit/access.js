// Chrome's permission to read an agency's address: asked when someone picks or adds that agency, for that address only.
// Outside the extension there is nothing to ask for (the agency then has to let any page read it).
import { originsOf } from './agencies.js';

const api = () => (typeof chrome !== 'undefined' ? chrome.permissions : null);

export async function canRead(agency) {
  const origins = originsOf(agency);
  return !api() || !origins.length || api().contains({ origins }).catch(() => false);
}
// Must run straight from a click, or Chrome won't show its question.
export async function askToRead(agency) {
  const origins = originsOf(agency);
  return !api() || !origins.length || api().request({ origins }).catch(() => false);
}
// Gives back what a removed agency had, unless another agency still uses the same address.
export async function giveBack(agency, others) {
  const used = new Set(others.flatMap(originsOf));
  const origins = originsOf(agency).filter((o) => !used.has(o));
  if (api() && origins.length) await api().remove({ origins }).catch(() => {});
}
