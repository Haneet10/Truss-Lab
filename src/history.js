/**
 * Undo/redo as a drawing revision log.
 *
 * Every committed edit becomes a revision with a letter, the way a drawing
 * office issues them: the opening state is revision 0, then A, B, … Z, AA …
 * Snapshots are plain JSON strings of the model, so a revision is immutable
 * and comparing two states is a string compare. Undo and redo move a cursor
 * through the log; a new edit after an undo drops the revisions ahead of the
 * cursor, as every editor does.
 */

/** Revision letter for the n-th entry: 0 → "0", 1 → "A", 26 → "Z", 27 → "AA". */
export function revisionLetter(n) {
  if (n <= 0) return "0";
  let s = "";
  for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s;
  return s;
}

export class History {
  /**
   * @param {number} limit  most revisions kept; the oldest drop off the front
   */
  constructor(limit = 100) {
    this.limit = limit;
    this.entries = [];
    this.cursor = -1;
    this.dropped = 0; // revisions that fell off the front, so letters stay stable
  }

  /** Start a fresh log with one opening revision. */
  reset(snapshot, label) {
    this.entries = [{ snapshot, label, n: 0 }];
    this.cursor = 0;
    this.dropped = 0;
  }

  get current() {
    return this.entries[this.cursor] ?? null;
  }

  /**
   * Record a new state. Returns the new entry, or null if nothing changed.
   * @param {string} snapshot  serialised model
   * @param {string} label     plain-language description of the edit
   * @param {object} [extra]   kept on the entry (e.g. { fit: true })
   */
  record(snapshot, label, extra = {}) {
    if (this.current && this.current.snapshot === snapshot) return null;
    const n = (this.current?.n ?? -1) + 1;
    this.entries.length = this.cursor + 1;
    const entry = { snapshot, label, n, ...extra };
    this.entries.push(entry);
    if (this.entries.length > this.limit) {
      this.entries.shift();
      this.dropped += 1;
    }
    this.cursor = this.entries.length - 1;
    return entry;
  }

  get canUndo() {
    return this.cursor > 0;
  }
  get canRedo() {
    return this.cursor < this.entries.length - 1;
  }

  /** Step back one revision; returns the entry now current, or null. */
  undo() {
    if (!this.canUndo) return null;
    this.cursor -= 1;
    return this.current;
  }

  /** Step forward one revision; returns the entry now current, or null. */
  redo() {
    if (!this.canRedo) return null;
    this.cursor += 1;
    return this.current;
  }

  /** Jump to an entry by its revision number; returns it, or null. */
  goTo(n) {
    const i = this.entries.findIndex((e) => e.n === n);
    if (i < 0) return null;
    this.cursor = i;
    return this.current;
  }

  /** The last `count` entries up to and including any redo tail, newest first. */
  recent(count = 4) {
    const end = Math.min(this.entries.length, Math.max(this.cursor + 1, this.cursor + 2));
    const start = Math.max(0, end - count);
    return this.entries.slice(start, end).reverse().map((e) => ({ ...e, letter: revisionLetter(e.n), undone: e.n > this.current.n }));
  }
}
