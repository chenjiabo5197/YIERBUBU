import { sameCharacterRef } from './catalog';
import type { CharacterRef, PackRuntime } from './types';

export interface ActivationSelectionSnapshot {
  readonly requestSeq?: number;
  readonly selection: CharacterRef;
  readonly version: number;
}

export type ActivationOutcome =
  | { readonly status: 'committed'; readonly selection: CharacterRef; readonly version: number }
  | { readonly status: 'deferred'; readonly selection: CharacterRef }
  | { readonly status: 'stale'; readonly selection: CharacterRef }
  | { readonly status: 'ignored_exiting'; readonly selection: CharacterRef }
  | { readonly status: 'failed'; readonly selection: CharacterRef; readonly error: string };

export interface ActivationAdapter {
  isHidden(): boolean;
  getCurrentRef(): CharacterRef;
  getCurrentPackId(): string;
  /**
   * Builds and trial-draws a candidate PackRuntime for external packs.
   * For same-pack member switches, may return null to indicate reuse of current runtime.
   */
  prepareRuntime(selection: CharacterRef): Promise<PackRuntime | null>;
  /**
   * Persists the validated target in Rust and returns the committed snapshot version.
   */
  commitSelection(selection: CharacterRef, requestSeq?: number): Promise<ActivationSelectionSnapshot>;
  /**
   * Switches the active host runtime/member (disposing old runtime when pack changes)
   * and resets transient gestures/effects/timers.
   */
  applyCommitted(selection: CharacterRef, preparedRuntime: PackRuntime | null, version: number): void;
  /**
   * Optional recovery fetch when broadcast delivery is suspected lost.
   */
  fetchSnapshot?(): Promise<ActivationSelectionSnapshot>;
}

interface ActivationOptions {
  readonly requestSeq?: number;
  readonly skipCommit?: boolean;
  readonly incomingVersion?: number;
}

/**
 * E1 activation transaction coordinator.
 *
 * Enforces:
 * - Monotonic request sequence deduplication (A->B->A, out-of-order async completion)
 * - Trial-draw before persistence; failure or stale request disposes candidate and keeps old pack
 * - Deferred activation while main window is hidden/suspended, applying on visibility restore
 * - Exit precedence over any pending or in-flight pack switch
 * - Version deduplication for cross-window snapshot broadcasts
 */
export class ActivationCoordinator {
  private committedVersion: number;
  private latestRequestSeq = 0;
  private latestRemoteSeq = 0;
  private pending: { selection: CharacterRef; options: ActivationOptions } | null = null;
  private inFlight = 0;
  private exiting = false;

  constructor(
    private readonly adapter: ActivationAdapter,
    initialVersion = 0,
  ) {
    this.committedVersion = initialVersion;
  }

  get version(): number {
    return this.committedVersion;
  }

  get deferredTarget(): CharacterRef | null {
    return this.pending?.selection ?? null;
  }

  get isExiting(): boolean {
    return this.exiting;
  }

  beginExit(): void {
    this.exiting = true;
    this.pending = null;
    this.latestRequestSeq++;
  }

  cancelPending(packId?: string): void {
    if (!packId || this.pending?.selection.packId === packId) this.pending = null;
  }

  async request(selection: CharacterRef, options: ActivationOptions = {}): Promise<ActivationOutcome> {
    if (options.requestSeq !== undefined) {
      if (options.requestSeq <= this.latestRemoteSeq) return { status: 'stale', selection };
      this.latestRemoteSeq = options.requestSeq;
    }
    return this.activate(selection, options);
  }

  private async activate(selection: CharacterRef, options: ActivationOptions): Promise<ActivationOutcome> {
    if (this.exiting) {
      return { status: 'ignored_exiting', selection };
    }
    if (
      options.incomingVersion !== undefined &&
      options.incomingVersion <= this.committedVersion &&
      sameCharacterRef(selection, this.adapter.getCurrentRef())
    ) {
      return { status: 'stale', selection };
    }

    const seq = ++this.latestRequestSeq;

    if (this.adapter.isHidden()) {
      this.pending = { selection, options };
      return { status: 'deferred', selection };
    }

    this.pending = null;
    this.inFlight = seq;
    try {
      return await this.prepareAndApply(selection, options, seq);
    } finally {
      if (this.inFlight === seq) this.inFlight = 0;
    }
  }

  private async prepareAndApply(selection: CharacterRef, options: ActivationOptions, seq: number): Promise<ActivationOutcome> {
    let prepared: PackRuntime | null = null;
    try {
      prepared = await this.adapter.prepareRuntime(selection);
    } catch (error) {
      return {
        status: 'failed',
        selection,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    if (this.exiting || seq !== this.latestRequestSeq) {
      prepared?.dispose();
      return { status: this.exiting ? 'ignored_exiting' : 'stale', selection };
    }

    if (this.adapter.isHidden()) {
      prepared?.dispose();
      this.pending = { selection, options };
      return { status: 'deferred', selection };
    }

    let snapshot: ActivationSelectionSnapshot;
    if (options.skipCommit) {
      snapshot = {
        selection,
        version: Math.max(this.committedVersion, options.incomingVersion ?? this.committedVersion),
      };
    } else {
      try {
        snapshot = await this.adapter.commitSelection(selection, options.requestSeq);
      } catch (error) {
        prepared?.dispose();
        return {
          status: 'failed',
          selection,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }

    if (this.exiting || seq !== this.latestRequestSeq) {
      prepared?.dispose();
      // If commit succeeded on backend before we were superseded, align via snapshot if needed.
      return { status: this.exiting ? 'ignored_exiting' : 'stale', selection };
    }

    this.committedVersion = Math.max(this.committedVersion, snapshot.version);
    this.adapter.applyCommitted(snapshot.selection, prepared, this.committedVersion);
    return { status: 'committed', selection: snapshot.selection, version: this.committedVersion };
  }

  async flushDeferredOnVisible(): Promise<ActivationOutcome | null> {
    if (this.exiting || this.adapter.isHidden() || !this.pending) return null;
    const { selection, options } = this.pending;
    this.pending = null;
    return this.activate(selection, options);
  }

  async reconcileFromBroadcast(snapshot: ActivationSelectionSnapshot): Promise<ActivationOutcome> {
    if (this.exiting) {
      return { status: 'ignored_exiting', selection: snapshot.selection };
    }
    // The backend broadcasts before invoke resolves. Never let an echo or
    // an older commit invalidate a newer trial draw, including a deferred one.
    const remoteSeq = snapshot.requestSeq;
    if ((remoteSeq !== undefined && remoteSeq < this.latestRemoteSeq)
      || ((this.inFlight || this.pending) && (remoteSeq ?? 0) <= this.latestRemoteSeq)) {
      return { status: 'stale', selection: snapshot.selection };
    }
    if (snapshot.version <= this.committedVersion) {
      return { status: 'stale', selection: snapshot.selection };
    }
    this.latestRemoteSeq = snapshot.requestSeq ?? this.latestRemoteSeq;
    return this.activate(snapshot.selection, { skipCommit: true, incomingVersion: snapshot.version });
  }

  async syncFromSnapshot(): Promise<ActivationOutcome | null> {
    if (this.exiting || !this.adapter.fetchSnapshot) return null;
    const snapshot = await this.adapter.fetchSnapshot();
    return this.reconcileFromBroadcast(snapshot);
  }
}
