// A sliding one-minute rate limit. take() records a call and says whether it is allowed.
// Refused calls are not recorded, so a burst of refusals does not extend the wait.
const WINDOW_MS = 60_000;

export function createLimiter(perMinute) {
  let calls = [];
  return {
    take(now = Date.now()) {
      calls = calls.filter((t) => t > now - WINDOW_MS);
      if (calls.length >= perMinute) return false;
      calls.push(now);
      return true;
    },
  };
}
