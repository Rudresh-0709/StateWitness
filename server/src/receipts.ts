import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  FlagValueSchema,
  type Receipt,
  type ReceiptTrigger,
} from '../../shared/types.ts';

const ReceiptSchema = z.object({
  id: z.string().min(1),
  changeId: z.string().min(1).optional(),
  startedAt: z.string().min(1),
  identity: z.string().min(1),
  testId: z.string().min(1),
  flagStateServer: z.record(z.string(), FlagValueSchema),
  flagStateObserved: z.record(z.string(), FlagValueSchema),
  stateMismatch: z.boolean(),
  passed: z.boolean(),
  errors: z.array(z.string()),
  screenshot: z.string().optional(),
  durationMs: z.number().nonnegative(),
  trigger: z.enum(['change', 'manual', 'seed']),
  simulated: z.boolean(),
});

const PersistedReceiptsFileSchema = z.object({
  receipts: z.array(ReceiptSchema),
});

export interface ReceiptListFilter {
  identity?: string;
  testId?: string;
  changeId?: string;
  trigger?: ReceiptTrigger;
  simulated?: boolean;
  limit?: number;
}

/**
 * Atomic JSON store for StateWitness execution receipts (`server/data/receipts.json`).
 * Preserves `trigger` and `simulated` fields explicitly per AGENTS.md data integrity rules.
 */
export class ReceiptStore {
  private readonly storeFilePath: string;
  private receipts: Receipt[] = [];

  constructor(storeFilePath: string) {
    this.storeFilePath = path.resolve(storeFilePath);
    this.loadFromDisk();
  }

  public reload(): void {
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    try {
      if (!fs.existsSync(this.storeFilePath)) return;
      const raw = fs.readFileSync(this.storeFilePath, 'utf8');
      const parsed = PersistedReceiptsFileSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        this.receipts = parsed.data.receipts;
      } else {
        console.warn(
          '[receipts] Persisted receipts file did not match schema, starting fresh.'
        );
      }
    } catch (err) {
      console.warn(
        '[receipts] Could not load persisted receipts, starting fresh:',
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  private saveToDisk(): void {
    const dir = path.dirname(this.storeFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${this.storeFilePath}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({ receipts: this.receipts }, null, 2),
      'utf8'
    );
    fs.renameSync(tmpPath, this.storeFilePath);
  }

  public add(receipt: Receipt): Receipt {
    const validated = ReceiptSchema.parse(receipt);
    this.receipts.push(validated);
    this.saveToDisk();
    return validated;
  }

  /**
   * Replaces only `simulated: true` receipts without touching any real runs.
   */
  public replaceSimulated(simulatedReceipts: Receipt[]): number {
    const validated = simulatedReceipts.map((r) => {
      const parsed = ReceiptSchema.parse(r);
      if (!parsed.simulated || parsed.trigger !== 'seed') {
        throw new Error('replaceSimulated only accepts receipts with simulated=true and trigger="seed"');
      }
      return parsed;
    });
    const realOnly = this.receipts.filter((r) => !r.simulated);
    this.receipts = [...realOnly, ...validated];
    this.saveToDisk();
    return validated.length;
  }

  public clearSimulated(): number {
    const before = this.receipts.length;
    this.receipts = this.receipts.filter((r) => !r.simulated);
    const removed = before - this.receipts.length;
    if (removed > 0) {
      this.saveToDisk();
    }
    return removed;
  }

  public list(filter: ReceiptListFilter = {}): Receipt[] {
    let items = [...this.receipts].sort((a, b) =>
      b.startedAt.localeCompare(a.startedAt)
    );

    if (filter.identity) {
      items = items.filter((r) => r.identity === filter.identity);
    }
    if (filter.testId) {
      items = items.filter((r) => r.testId === filter.testId);
    }
    if (filter.changeId) {
      items = items.filter((r) => r.changeId === filter.changeId);
    }
    if (filter.trigger) {
      items = items.filter((r) => r.trigger === filter.trigger);
    }
    if (filter.simulated !== undefined) {
      items = items.filter((r) => r.simulated === filter.simulated);
    }
    if (filter.limit !== undefined && filter.limit > 0) {
      items = items.slice(0, filter.limit);
    }

    return items;
  }

  public getById(id: string): Receipt | null {
    return this.receipts.find((r) => r.id === id) ?? null;
  }

  public count(): number {
    return this.receipts.length;
  }
}
