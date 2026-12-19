import { HomeStore } from './store.js';

/**
 * One throwaway demo home per visitor or signed-in session, so nobody sees anyone else's changes.
 * Bounded in size and idle time; never persisted and never connected to real devices.
 */
export class DemoSandboxes {
  private homes = new Map<string, { store: HomeStore; lastUsed: number }>();

  constructor(
    private max = 500,
    private idleMs = 2 * 3600_000,
    private now = () => Date.now(),
    private make = () => new HomeStore(),
  ) {}

  get size() { return this.homes.size; }

  get(key: string): HomeStore {
    let entry = this.homes.get(key);
    if (!entry) {
      if (this.homes.size >= this.max) this.evictOldest();
      entry = { store: this.make(), lastUsed: 0 };
      this.homes.set(key, entry);
    }
    entry.lastUsed = this.now();
    return entry.store;
  }

  /** Advances every sandbox and drops idle ones. */
  tick(dtSec: number) {
    const cutoff = this.now() - this.idleMs;
    for (const [key, e] of this.homes) {
      if (e.lastUsed < cutoff) this.homes.delete(key);
      else e.store.tick(dtSec);
    }
  }

  private evictOldest() {
    let oldest: string | undefined;
    for (const [key, e] of this.homes) if (!oldest || e.lastUsed < this.homes.get(oldest)!.lastUsed) oldest = key;
    if (oldest) this.homes.delete(oldest);
  }
}
