import { AssessmentError, toAssessmentError, type Answer, type AnswerMap, type AttemptView, type PublicQuestion, type SaveResult } from "../../api/assessment";
import { answersEqual } from "./assessment-model";
import type { SaveStatus } from "./assessment-model";

/** Minimal storage surface (a subset of `Storage`) so tests can inject a fake. */
export interface DraftStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }

const PREFIX = "nichigo.assessment";
const draftKey = (attemptId: string) => `${PREFIX}.draft.${attemptId}`;
const questionsKey = (attemptId: string) => `${PREFIX}.questions.${attemptId}`;

export interface Draft { baseVersion: number; pending: AnswerMap }

/** Browser-held unsynced answers per attempt. Every access is wrapped: private mode or a full quota never breaks the flow. */
export function createDraftStore(storage: DraftStorage | null) {
  return {
    load(attemptId: string): Draft | null {
      try {
        const raw = storage?.getItem(draftKey(attemptId));
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null) return null;
        const d = parsed as { baseVersion?: unknown; pending?: unknown };
        if (typeof d.baseVersion !== "number" || typeof d.pending !== "object" || d.pending === null) return null;
        return { baseVersion: d.baseVersion, pending: d.pending as AnswerMap };
      } catch { return null; }
    },
    save(attemptId: string, draft: Draft): void {
      try {
        if (Object.keys(draft.pending).length === 0) storage?.removeItem(draftKey(attemptId));
        else storage?.setItem(draftKey(attemptId), JSON.stringify(draft));
      } catch { /* storage unavailable */ }
    },
    clear(attemptId: string): void {
      try { storage?.removeItem(draftKey(attemptId)); } catch { /* storage unavailable */ }
    },
    /** Question snapshot so a submitted attempt can be reviewed on this device (the result route carries no prompts). */
    saveQuestions(attemptId: string, questions: PublicQuestion[]): void {
      try { storage?.setItem(questionsKey(attemptId), JSON.stringify(questions)); } catch { /* storage unavailable */ }
    },
    loadQuestions(attemptId: string): PublicQuestion[] | null {
      try {
        const raw = storage?.getItem(questionsKey(attemptId));
        if (!raw) return null;
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as PublicQuestion[]) : null;
      } catch { return null; }
    },
  };
}
export type DraftStore = ReturnType<typeof createDraftStore>;

/** Pending answers of a stored draft apply only when the server is still at the version the draft was made against. */
export function restoreDraft(attempt: AttemptView, draft: Draft | null): { pending: AnswerMap; stale: boolean } {
  if (!draft || Object.keys(draft.pending).length === 0) return { pending: {}, stale: false };
  if (draft.baseVersion !== attempt.version) return { pending: {}, stale: true };
  const known = new Set(attempt.questions.map((q) => q.questionId));
  const pending: AnswerMap = {};
  for (const [id, a] of Object.entries(draft.pending)) if (known.has(id)) pending[id] = a;
  return { pending, stale: false };
}

export interface AutosaveOptions {
  attemptId: string;
  version: number;
  pending?: AnswerMap;
  save: (attemptId: string, version: number, answers: AnswerMap) => Promise<SaveResult>;
  store: DraftStore;
  onStatus: (status: SaveStatus) => void;
  onSynced: (version: number, sent: AnswerMap) => void;
  onConflict: (attempt: AttemptView | null) => void;
  onExpired: () => void;
  onUnavailable: () => void;
  onNotInProgress: () => void;
  delayMs?: number;
  isOnline?: () => boolean;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * Debounced autosave of changed answers with the last known version. Offline or failing saves keep the answers in
 * `pending` (mirrored in browser storage); `flush()` (online event, next interaction, retry button) sends them again.
 * A version conflict hands control back to the caller, which replaces local state with the server's view.
 */
export class AutosaveController {
  private version: number;
  private pending: AnswerMap;
  private timer: unknown = null;
  private inFlight = false;
  private again = false;
  private stopped = false;
  private readonly delay: number;

  constructor(private readonly o: AutosaveOptions) {
    this.version = o.version;
    this.pending = { ...(o.pending ?? {}) };
    this.delay = o.delayMs ?? 600;
  }

  get pendingCount() { return Object.keys(this.pending).length; }
  get currentVersion() { return this.version; }

  /** Resets after the caller replaced state with a server view. */
  reset(version: number) {
    this.version = version; this.pending = {}; this.cancelTimer(); this.o.store.clear(this.o.attemptId);
  }

  queue(questionId: string, answer: Answer | null) {
    if (this.stopped) return;
    if (answer) this.pending[questionId] = answer; else delete this.pending[questionId];
    this.persist();
    if (this.pendingCount === 0) { this.cancelTimer(); return; }
    this.schedule();
  }

  /** Immediate attempt to send everything pending (no debounce). */
  flush(): Promise<void> {
    this.cancelTimer();
    return this.send();
  }

  dispose() { this.stopped = true; this.cancelTimer(); }

  private schedule() {
    this.cancelTimer();
    const set = this.o.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.timer = set(() => { this.timer = null; void this.send(); }, this.delay);
  }
  private cancelTimer() {
    if (this.timer === null) return;
    (this.o.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>)))(this.timer);
    this.timer = null;
  }
  private persist() { this.o.store.save(this.o.attemptId, { baseVersion: this.version, pending: this.pending }); }

  private async send(): Promise<void> {
    if (this.stopped || this.pendingCount === 0) return;
    if (this.inFlight) { this.again = true; return; }
    if (this.o.isOnline && !this.o.isOnline()) { this.o.onStatus("offline"); return; }
    const sent: AnswerMap = { ...this.pending };
    this.inFlight = true;
    let ok = false;
    this.o.onStatus("saving");
    try {
      const result = await this.o.save(this.o.attemptId, this.version, sent);
      if (this.stopped) return;
      this.version = result.version;
      for (const [id, a] of Object.entries(sent)) if (answersEqual(this.pending[id], a)) delete this.pending[id];
      this.persist();
      this.o.onSynced(this.version, sent);
      this.o.onStatus(this.pendingCount ? "saving" : "saved");
      ok = true;
    } catch (raw) {
      if (this.stopped) return;
      this.handleError(toAssessmentError(raw));
    } finally {
      this.inFlight = false;
    }
    if (ok && !this.stopped && this.pendingCount > 0 && this.timer === null) {
      this.again = false;
      this.schedule();
    }
  }

  private handleError(error: AssessmentError) {
    switch (error.kind) {
      case "network": this.o.onStatus("offline"); return;
      case "version_conflict": this.pending = {}; this.o.store.clear(this.o.attemptId); this.o.onConflict(error.attempt); return;
      case "expired": this.o.onExpired(); return;
      case "unavailable": this.o.onUnavailable(); return;
      case "not_in_progress": this.o.onNotInProgress(); return;
      case "invalid_answer": this.o.onStatus("error"); return;
      default: this.o.onStatus("error");
    }
  }
}
