// Client-side bot guard for Photo Duel. A pick counts only if the pair has been on screen for at least
// minDwellMs and the previous counted duel was at least minGapMs ago. Time is passed in (performance.now()),
// so tests can drive it. A production system would repeat these checks on the server.
export class DuelGuard {
  constructor({ minDwellMs = 600, minGapMs = 2000 } = {}) {
    this.minDwellMs = minDwellMs;
    this.minGapMs = minGapMs;
    this.shownAt = null;
    this.lastAt = null;
  }

  // Call when a new pair becomes visible (images decoded, tab visible).
  shown(now) { this.shownAt = now; }

  // Call when the pair is hidden (tab switch, page in background).
  hidden() { this.shownAt = null; }

  check(now) {
    if (this.shownAt === null) return { ok: false, reason: "hidden" };
    const dwell = now - this.shownAt;
    if (dwell < this.minDwellMs) return { ok: false, reason: "dwell", dwell, need: this.minDwellMs };
    if (this.lastAt !== null && now - this.lastAt < this.minGapMs) {
      return { ok: false, reason: "rate", wait: this.minGapMs - (now - this.lastAt) };
    }
    this.lastAt = now;
    return { ok: true, dwell };
  }
}
