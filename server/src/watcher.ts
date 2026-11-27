import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  FlagChange,
  FlagChangeKind,
  FlagChangeSource,
  FlagSnapshot,
  FlagValue,
} from '../../shared/types.ts';
import { flagValuesEqual } from './flagsmith.ts';

export type PersistedWatcherState = {
  latestSnapshot: FlagSnapshot | null;
  changes: FlagChange[];
};

export type WatcherSnapshotProvider = () => Promise<FlagSnapshot>;

export type ChangeListener = (changes: FlagChange[]) => void | Promise<void>;

/**
 * Classifies how a single flag changed between two snapshots.
 */
export function classifyChangeKind(
  before: FlagValue,
  after: FlagValue
): FlagChangeKind {
  const enabledChanged = before.enabled !== after.enabled;
  const rolloutChanged = (before.rolloutPct ?? null) !== (after.rolloutPct ?? null);
  const valueChanged = (before.value ?? null) !== (after.value ?? null);

  if (enabledChanged) return 'toggle';
  if (rolloutChanged) return 'rollout';
  if (valueChanged) return 'value';
  return 'unknown';
}

/**
 * Diffs two consecutive FlagSnapshots into typed FlagChange records.
 */
export function diffSnapshots(
  prev: FlagSnapshot,
  next: FlagSnapshot,
  source: FlagChangeSource = 'poll'
): FlagChange[] {
  const changes: FlagChange[] = [];
  const allFlagNames = new Set([
    ...Object.keys(prev.flags),
    ...Object.keys(next.flags),
  ]);

  for (const flagName of Array.from(allFlagNames).sort()) {
    const before: FlagValue = prev.flags[flagName] ?? { enabled: false, value: null };
    const after: FlagValue = next.flags[flagName] ?? { enabled: false, value: null };

    if (flagValuesEqual(before, after)) {
      continue;
    }

    changes.push({
      id: `chg_${crypto.randomUUID().slice(0, 12)}`,
      detectedAt: next.takenAt,
      flagName,
      kind: classifyChangeKind(before, after),
      before,
      after,
      source,
    });
  }

  return changes;
}

export class FlagWatcher {
  private readonly getSnapshot: WatcherSnapshotProvider;
  private readonly pollIntervalMs: number;
  private readonly storeFilePath: string;
  private readonly listeners = new Set<ChangeListener>();

  private state: PersistedWatcherState = {
    latestSnapshot: null,
    changes: [],
  };
  private timer: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private lastError: string | null = null;
  private lastPollAt: string | null = null;

  constructor(options: {
    getSnapshot: WatcherSnapshotProvider;
    pollIntervalSeconds: number;
    storeFilePath: string;
  }) {
    this.getSnapshot = options.getSnapshot;
    this.pollIntervalMs = Math.max(1000, options.pollIntervalSeconds * 1000);
    this.storeFilePath = path.resolve(options.storeFilePath);
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storeFilePath)) return;
      const raw = fs.readFileSync(this.storeFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedWatcherState>;
      this.state = {
        latestSnapshot: parsed.latestSnapshot ?? null,
        changes: Array.isArray(parsed.changes) ? parsed.changes : [],
      };
    } catch (err) {
      console.warn(
        '[watcher] Could not load persisted watcher state, starting fresh:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private saveToDisk(): void {
    const dir = path.dirname(this.storeFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.storeFilePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storeFilePath);
  }

  public onChanges(listener: ChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getChanges(): FlagChange[] {
    return [...this.state.changes];
  }

  public getLatestSnapshot(): FlagSnapshot | null {
    return this.state.latestSnapshot;
  }

  public getStatus(): {
    running: boolean;
    pollIntervalSeconds: number;
    lastPollAt: string | null;
    lastError: string | null;
    changeCount: number;
  } {
    return {
      running: this.timer !== null,
      pollIntervalSeconds: Math.round(this.pollIntervalMs / 1000),
      lastPollAt: this.lastPollAt,
      lastError: this.lastError,
      changeCount: this.state.changes.length,
    };
  }

  public async pollOnce(): Promise<FlagChange[]> {
    if (this.polling) {
      return [];
    }

    this.polling = true;
    try {
      const nextSnapshot = await this.getSnapshot();
      this.lastPollAt = nextSnapshot.takenAt;
      this.lastError = null;

      if (!this.state.latestSnapshot) {
        this.state.latestSnapshot = nextSnapshot;
        this.saveToDisk();
        return [];
      }

      const detected = diffSnapshots(this.state.latestSnapshot, nextSnapshot, 'poll');
      this.state.latestSnapshot = nextSnapshot;

      if (detected.length > 0) {
        this.state.changes.push(...detected);
        this.saveToDisk();
        for (const listener of this.listeners) {
          try {
            await listener(detected);
          } catch (listenerErr) {
            console.error(
              '[watcher] Change listener error:',
              listenerErr instanceof Error ? listenerErr.message : String(listenerErr)
            );
          }
        }
      } else {
        this.saveToDisk();
      }

      return detected;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message !== this.lastError) {
        console.warn('[watcher] Poll warning:', message);
      }
      this.lastError = message;
      return [];
    } finally {
      this.polling = false;
    }
  }

  public start(): void {
    if (this.timer) return;
    void this.pollOnce();
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, this.pollIntervalMs);
  }

  public stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}
