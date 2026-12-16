export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

interface CircuitRecord {
  state: CircuitState;
  consecutiveFailures: number;
  failureTimestamps: number[];
  openedAt: number;
  cooldownMs: number;
}

const SESSION_KEY = 'glossa_circuit_breakers_v1';
const WINDOW_MS = 2 * 60 * 1000;
const FAILURE_THRESHOLD = 3;
const BASE_COOLDOWN_MS = 30 * 1000;
const MAX_COOLDOWN_MS = 180 * 1000;

export class CircuitBreakerManager {
  private records = new Map<string, CircuitRecord>();
  private loaded = false;

  constructor(private readonly now: () => number = () => Date.now()) {}

  async hydrate(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.session) {
        const res = await chrome.storage.session.get(SESSION_KEY);
        const raw = res[SESSION_KEY] as Record<string, CircuitRecord> | undefined;
        if (raw) {
          for (const [id, rec] of Object.entries(raw)) {
            this.records.set(id, rec);
          }
        }
      }
    } catch {
      // Ignore session storage unavailability in non-extension test environments
    }
  }

  private persist(): void {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.session) {
        const obj: Record<string, CircuitRecord> = {};
        for (const [k, v] of this.records.entries()) {
          obj[k] = v;
        }
        void chrome.storage.session.set({ [SESSION_KEY]: obj });
      }
    } catch {
      // Non-fatal
    }
  }

  private getOrInit(providerId: string): CircuitRecord {
    let rec = this.records.get(providerId);
    if (!rec) {
      rec = {
        state: 'CLOSED',
        consecutiveFailures: 0,
        failureTimestamps: [],
        openedAt: 0,
        cooldownMs: BASE_COOLDOWN_MS,
      };
      this.records.set(providerId, rec);
    }
    return rec;
  }

  canExecute(providerId: string): boolean {
    const rec = this.getOrInit(providerId);
    const t = this.now();

    if (rec.state === 'CLOSED') return true;
    if (rec.state === 'OPEN') {
      if (t - rec.openedAt >= rec.cooldownMs) {
        rec.state = 'HALF_OPEN';
        this.persist();
        return true;
      }
      return false;
    }
    // HALF_OPEN: allow probe
    return true;
  }

  getState(providerId: string): CircuitState {
    const rec = this.getOrInit(providerId);
    if (rec.state === 'OPEN' && this.now() - rec.openedAt >= rec.cooldownMs) {
      return 'HALF_OPEN';
    }
    return rec.state;
  }

  recordSuccess(providerId: string): void {
    const rec = this.getOrInit(providerId);
    rec.state = 'CLOSED';
    rec.consecutiveFailures = 0;
    rec.failureTimestamps = [];
    rec.cooldownMs = BASE_COOLDOWN_MS;
    this.persist();
  }

  recordTransientFailure(providerId: string): void {
    const rec = this.getOrInit(providerId);
    const t = this.now();

    if (rec.state === 'HALF_OPEN') {
      rec.state = 'OPEN';
      rec.openedAt = t;
      rec.cooldownMs = Math.min(MAX_COOLDOWN_MS, rec.cooldownMs * 2);
      this.persist();
      return;
    }

    rec.failureTimestamps = rec.failureTimestamps.filter((ts) => t - ts <= WINDOW_MS);
    rec.failureTimestamps.push(t);
    rec.consecutiveFailures++;

    if (rec.consecutiveFailures >= FAILURE_THRESHOLD || rec.failureTimestamps.length >= FAILURE_THRESHOLD) {
      rec.state = 'OPEN';
      rec.openedAt = t;
      rec.cooldownMs = BASE_COOLDOWN_MS;
    }
    this.persist();
  }

  reset(providerId?: string): void {
    if (providerId) {
      this.records.delete(providerId);
    } else {
      this.records.clear();
    }
    this.persist();
  }
}
