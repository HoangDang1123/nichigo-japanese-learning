"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { assessmentApi, toAssessmentError, type Answer, type AttemptResult, type AttemptView, type PublicQuestion } from "../../api/assessment";
import { Dialog } from "../ui/dialog";
import {
  SAVE_LABEL, answeredCount, committable, dotState, sessionFromAttempt, sessionReducer, submitState, unansweredIndexes, type SaveStatus,
} from "./assessment-model";
import { AutosaveController, createDraftStore, restoreDraft, type DraftStore } from "./autosave";
import { QuestionBody } from "./question-renderers";
import styles from "./assessment.module.css";

export const CONFLICT_NOTICE = "Bài đã được cập nhật ở nơi khác";
export const EXPIRED_NOTICE = "Bài làm đã hết hạn";

export function browserDraftStore(): DraftStore {
  let storage: Storage | null = null;
  try { storage = typeof window === "undefined" ? null : window.localStorage; } catch { storage = null; }
  return createDraftStore(storage);
}

export interface AttemptRunnerProps {
  attempt: AttemptView;
  lessonTitle: string;
  lessonHref: string;
  resumePrompt: boolean;
  onResult: (result: AttemptResult, questions: PublicQuestion[]) => void;
  onExpired: () => void;
  onUnavailable: () => void;
  onRestarted: (attempt: AttemptView) => void;
}

function SaveChip({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  const chip = `${styles.saveChip} ${styles[`save_${status}`]}`;
  return <span role="status" aria-live="polite">
    {status === "error"
      ? <button type="button" className={`${chip} ${styles.saveRetry}`} onClick={onRetry}>{SAVE_LABEL.error}</button>
      : <span className={chip}>{SAVE_LABEL[status]}</span>}
  </span>;
}

export function AttemptRunner({ attempt, lessonTitle, lessonHref, resumePrompt, onResult, onExpired, onUnavailable, onRestarted }: AttemptRunnerProps) {
  const store = React.useMemo(() => browserDraftStore(), []);
  const initial = React.useMemo(() => restoreDraft(attempt, store.load(attempt.attemptId)), [attempt, store]);
  const [state, dispatch] = React.useReducer(sessionReducer, undefined, () => sessionFromAttempt(attempt, initial.pending));
  const [mode, setMode] = React.useState<"question" | "review">("question");
  const [notice, setNotice] = React.useState<string | null>(initial.stale ? CONFLICT_NOTICE : null);
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(resumePrompt);
  const [restarting, setRestarting] = React.useState(false);
  const controller = React.useRef<AutosaveController | null>(null);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  const firstFocus = React.useRef(true);
  const stateRef = React.useRef(state);
  React.useEffect(() => { stateRef.current = state; }, [state]);
  const callbacks = React.useRef({ onExpired, onUnavailable });
  React.useEffect(() => { callbacks.current = { onExpired, onUnavailable }; }, [onExpired, onUnavailable]);

  const replaceFromServer = React.useCallback((server: AttemptView) => {
    dispatch({ type: "replace", attempt: server });
    controller.current?.reset(server.version);
    store.saveQuestions(server.attemptId, server.questions);
    setNotice(CONFLICT_NOTICE);
    setSubmitError(null);
  }, [store]);

  React.useEffect(() => {
    store.saveQuestions(attempt.attemptId, attempt.questions);
    const ctl = new AutosaveController({
      attemptId: attempt.attemptId, version: attempt.version, pending: initial.pending, store,
      save: (id, version, answers) => assessmentApi.save(id, version, answers),
      onStatus: (save) => dispatch({ type: "status", save }),
      onSynced: (version, sent) => dispatch({ type: "synced", version, sent }),
      onConflict: (server) => {
        if (server) { replaceFromServer(server); return; }
        assessmentApi.get(attempt.attemptId).then((found) => {
          if (found.status === "submitted") onResult(found, stateRef.current.questions); else replaceFromServer(found);
        }, () => dispatch({ type: "status", save: "error" }));
      },
      onExpired: () => callbacks.current.onExpired(),
      onUnavailable: () => callbacks.current.onUnavailable(),
      onNotInProgress: () => {
        assessmentApi.get(attempt.attemptId).then((found) => {
          if (found.status === "submitted") onResult(found, stateRef.current.questions); else replaceFromServer(found);
        }, () => dispatch({ type: "status", save: "error" }));
      },
      isOnline: () => typeof navigator === "undefined" || navigator.onLine !== false,
    });
    controller.current = ctl;
    if (ctl.pendingCount > 0) void ctl.flush();
    const online = () => { void ctl.flush(); };
    window.addEventListener("online", online);
    return () => { window.removeEventListener("online", online); ctl.dispose(); controller.current = null; };
    // The attempt identity is the lifetime of the controller; `attempt` props are read once on mount (the parent keys this component by attempt id).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentIndex = state.current;
  React.useEffect(() => {
    if (firstFocus.current) { firstFocus.current = false; return; }
    headingRef.current?.focus({ preventScroll: false });
  }, [currentIndex, mode]);

  const question = state.questions[currentIndex];
  const total = state.questions.length;
  const onAnswer = (answer: Answer) => {
    dispatch({ type: "answer", questionId: question.questionId, answer });
    controller.current?.queue(question.questionId, committable(question, answer));
  };

  const submit = async () => {
    if (submitting) return;
    setSubmitting(true); setSubmitError(null);
    try {
      const result = await assessmentApi.submit(attempt.attemptId, controller.current?.currentVersion ?? state.version);
      store.clear(attempt.attemptId);
      onResult(result, state.questions);
    } catch (raw) {
      const error = toAssessmentError(raw);
      if (error.kind === "incomplete") {
        const first = unansweredIndexes(state)[0];
        setMode("question");
        dispatch({ type: "goto", index: first ?? 0 });
        setSubmitError("Bạn cần trả lời tất cả các câu trước khi nộp bài.");
      } else if (error.kind === "version_conflict" && error.attempt) replaceFromServer(error.attempt);
      else if (error.kind === "expired") onExpired();
      else if (error.kind === "unavailable") onUnavailable();
      else setSubmitError(error.kind === "network" ? error.message : "Chưa nộp được bài. Vui lòng thử lại.");
    } finally { setSubmitting(false); }
  };

  const restart = async () => {
    setRestarting(true);
    try { onRestarted(await assessmentApi.restart(attempt.attemptId, controller.current?.currentVersion ?? state.version)); }
    catch (raw) {
      const error = toAssessmentError(raw);
      if (error.kind === "expired") onExpired(); else if (error.kind === "unavailable") onUnavailable();
      else { setNotice("Chưa tạo được bài mới. Vui lòng thử lại."); setDialogOpen(false); }
    } finally { setRestarting(false); }
  };

  const gate = submitState(state);
  const answered = answeredCount(state);
  const retrySave = () => { void controller.current?.flush(); };

  const dialog = <Dialog isOpen={dialogOpen} onClose={() => setDialogOpen(false)} title={`Bạn đang làm dở (${answered}/${total} câu)`}
    description="Bạn có thể tiếp tục bài đang làm hoặc bắt đầu lại với bộ câu mới."
    footer={<div className={styles.dialogActions}>
      <button type="button" className={styles.secondaryAction} disabled={restarting} onClick={() => void restart()}>{restarting ? "Đang tạo bài mới…" : "Làm lại từ đầu"}</button>
      <button type="button" className={styles.primaryAction} onClick={() => setDialogOpen(false)}>Tiếp tục</button>
    </div>}><p>Các câu bạn đã trả lời được giữ lại nếu bạn chọn tiếp tục.</p></Dialog>;

  const noticeBar = notice && <div className={styles.notice} role="status"><span>{notice}</span><button type="button" className={styles.noticeClose} onClick={() => setNotice(null)} aria-label="Đóng thông báo">×</button></div>;

  if (mode === "review") {
    const missing = unansweredIndexes(state);
    return <div className={styles.page}>
      {dialog}
      <header className={styles.head}>
        <Link href={lessonHref} className={styles.backLink}><ArrowLeft size={16} aria-hidden="true" />Về bài học</Link>
        <h1 ref={headingRef} tabIndex={-1} className={styles.title}>Xem lại trước khi nộp</h1>
        <div className={styles.headRow}><p className={styles.counter}>Đã trả lời {answered}/{total} câu</p><SaveChip status={state.save} onRetry={retrySave} /></div>
      </header>
      {noticeBar}
      <section className={styles.panel} aria-label="Danh sách câu hỏi">
        {missing.length > 0
          ? <><p className={styles.reviewNote}>Còn {missing.length} câu chưa trả lời. Chạm vào câu để quay lại làm.</p>
            <ul className={styles.missingList}>{missing.map((i) => <li key={i}><button type="button" className={styles.linkButton} onClick={() => { dispatch({ type: "goto", index: i }); setMode("question"); }}>Câu {i + 1}: chưa trả lời</button></li>)}</ul></>
          : <p className={styles.reviewNote}>Bạn đã trả lời tất cả các câu.</p>}
        {gate.reason === "unsynced" && <p className={styles.reviewNote} role="status">Đang chờ lưu các câu trả lời lên máy chủ. Bạn có thể nộp bài khi tất cả đã được lưu.</p>}
        {submitError && <p className={styles.errorText} role="alert">{submitError}</p>}
        <div className={styles.actions}>
          <button type="button" className={styles.secondaryAction} onClick={() => setMode("question")}>Quay lại làm bài</button>
          <button type="button" className={styles.primaryAction} disabled={!gate.canSubmit || submitting} onClick={() => void submit()}>{submitting ? "Đang nộp…" : "Nộp bài"}</button>
        </div>
      </section>
    </div>;
  }

  return <div className={styles.page}>
    {dialog}
    <header className={styles.head}>
      <Link href={lessonHref} className={styles.backLink}><ArrowLeft size={16} aria-hidden="true" />Về bài học</Link>
      <p className={styles.lessonTitle}>{lessonTitle}</p>
      <div className={styles.headRow}>
        <p className={styles.counter}>Câu {state.current + 1}/{total}</p>
        <SaveChip status={state.save} onRetry={retrySave} />
      </div>
      <ol className={styles.dots} aria-label="Danh sách câu hỏi">
        {state.questions.map((q, i) => {
          const s = dotState(state, i);
          return <li key={q.questionId}><button type="button" aria-current={i === state.current ? "step" : undefined}
            aria-label={`Câu ${i + 1}, ${s === "answered" ? "đã trả lời" : "chưa trả lời"}${i === state.current ? ", câu hiện tại" : ""}`}
            className={`${styles.dot} ${s === "answered" ? styles.dotAnswered : ""} ${i === state.current ? styles.dotCurrent : ""}`}
            onClick={() => dispatch({ type: "goto", index: i })}>{i + 1}</button></li>;
        })}
      </ol>
    </header>
    {noticeBar}
    <section className={styles.panel} aria-labelledby="question-heading">
      <h2 id="question-heading" ref={headingRef} tabIndex={-1} className={styles.prompt}>{question.promptVi}</h2>
      {question.promptJa && <p className={styles.promptJa} lang="ja">{question.promptJa}</p>}
      <QuestionBody key={question.questionId} question={question} answer={state.answers[question.questionId]} onChange={onAnswer} />
      {submitError && <p className={styles.errorText} role="alert">{submitError}</p>}
    </section>
    <nav className={styles.navRow} aria-label="Chuyển câu hỏi">
      <button type="button" className={styles.secondaryAction} disabled={state.current === 0} onClick={() => dispatch({ type: "goto", index: state.current - 1 })}><ArrowLeft size={16} aria-hidden="true" />Câu trước</button>
      {state.current < total - 1
        ? <button type="button" className={styles.primaryAction} onClick={() => dispatch({ type: "goto", index: state.current + 1 })}>Câu sau<ArrowRight size={16} aria-hidden="true" /></button>
        : <button type="button" className={styles.primaryAction} onClick={() => { setSubmitError(null); setMode("review"); }}>Xem lại &amp; nộp bài<ArrowRight size={16} aria-hidden="true" /></button>}
    </nav>
    <button type="button" className={styles.linkButton} onClick={() => { setSubmitError(null); setMode("review"); }}>Xem lại danh sách câu hỏi</button>
  </div>;
}
