"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { toPracticeError, practiceApi, type PracticeSet } from "../../api/practice";
import { QuestionBody } from "../assessment/question-renderers";
import {
  SUMMARY_NOTE, canCheck, correctAnswerLines, practiceReducer, startPractice, summarize, summaryText, type PracticeState,
} from "./practice-model";
import assessmentStyles from "../assessment/assessment.module.css";
import styles from "./practice.module.css";

export const PRACTICE_BADGE = "Luyện tập · không lưu kết quả";

/** Feedback block: announced politely, focused when it appears (focus moves back to the prompt on the next question). */
export function FeedbackPanel({ state, headingRef }: { state: PracticeState; headingRef?: React.Ref<HTMLHeadingElement> }) {
  const question = state.questions[state.index];
  const feedback = state.feedback;
  if (!feedback || !question) return null;
  const lines = correctAnswerLines(question, feedback);
  return <div role="status" aria-live="polite" className={`${styles.feedback} ${feedback.correct ? styles.feedbackGood : styles.feedbackBad}`}>
    <h3 ref={headingRef} tabIndex={-1} className={styles.feedbackTitle}>
      <span aria-hidden="true">{feedback.correct ? "✓ " : "✗ "}</span>{feedback.correct ? "Đúng rồi!" : "Chưa đúng"}
    </h3>
    <dl className={styles.feedbackAnswer}>
      <dt>Đáp án đúng</dt>
      <dd lang="ja">
        {lines === null || lines.length === 0
          ? <span className={assessmentStyles.muted}>Không hiển thị được đáp án</span>
          : lines.map((l, i) => <span key={i} className={assessmentStyles.answerLineText}>{l}</span>)}
      </dd>
    </dl>
    {feedback.explanationVi && <p className={assessmentStyles.explanation}><strong>Giải thích:</strong> {feedback.explanationVi}</p>}
  </div>;
}

export function PracticeSummaryView({ state, lessonTitle, lessonHref, assessmentHref, busy, onAgain, headingRef }: {
  state: PracticeState; lessonTitle: string; lessonHref: string; assessmentHref: string; busy: boolean; onAgain: () => void;
  headingRef?: React.Ref<HTMLHeadingElement>;
}) {
  const summary = summarize(state);
  return <section className={assessmentStyles.resultHead} aria-labelledby="practice-done-heading">
    <p className={styles.badge}>{PRACTICE_BADGE}</p>
    <h1 id="practice-done-heading" ref={headingRef} tabIndex={-1} className={assessmentStyles.resultTitle}>Xong phần luyện tập: {lessonTitle}</h1>
    <p className={assessmentStyles.summaryLine}>{summaryText(summary)}.</p>
    <p className={assessmentStyles.encourage}>{SUMMARY_NOTE}</p>
    <div className={assessmentStyles.actions}>
      <button type="button" className={assessmentStyles.primaryAction} disabled={busy} onClick={onAgain}>{busy ? "Đang tạo lượt mới…" : "Luyện tập lại"}</button>
      <Link href={assessmentHref} className={assessmentStyles.secondaryAction}>Làm bài kiểm tra</Link>
      <Link href={lessonHref} className={assessmentStyles.secondaryAction}>Về bài học</Link>
    </div>
  </section>;
}

export interface PracticeRunnerProps {
  set: PracticeSet;
  lessonTitle: string;
  lessonHref: string;
  assessmentHref: string;
  busy: boolean;
  onAgain: () => void;
  onLocked: () => void;
  onUnavailable: () => void;
}

export function PracticeRunner({ set, lessonTitle, lessonHref, assessmentHref, busy, onAgain, onLocked, onUnavailable }: PracticeRunnerProps) {
  const [state, dispatch] = React.useReducer(practiceReducer, set.questions, startPractice);
  const [staleQuestion, setStaleQuestion] = React.useState(false);
  const promptRef = React.useRef<HTMLHeadingElement>(null);
  const feedbackRef = React.useRef<HTMLHeadingElement>(null);
  const doneRef = React.useRef<HTMLHeadingElement>(null);
  const controller = React.useRef<AbortController | null>(null);
  const first = React.useRef(true);
  React.useEffect(() => () => controller.current?.abort(), []);

  // Focus: feedback after a check, the new prompt after "Câu tiếp theo" / retry, the summary at the end.
  const { phase, index, attempt } = state;
  React.useEffect(() => {
    if (phase === "feedback") feedbackRef.current?.focus();
    else if (phase === "done") doneRef.current?.focus();
    else if (phase === "answering") {
      if (first.current) { first.current = false; return; }
      promptRef.current?.focus();
    }
  }, [phase, index, attempt]);

  const question = state.questions[state.index];
  const total = state.questions.length;

  const check = async () => {
    if (!question || !canCheck(state) || !state.answer) return;
    const answer = state.answer;
    dispatch({ type: "check-start" });
    setStaleQuestion(false);
    controller.current?.abort();
    const ctl = new AbortController();
    controller.current = ctl;
    try {
      const result = await practiceApi.check(set.lessonSlug, question, answer, ctl.signal);
      if (!ctl.signal.aborted) dispatch({ type: "check-done", questionId: question.questionId, result });
    } catch (raw) {
      if (ctl.signal.aborted) return;
      const error = toPracticeError(raw);
      if (error.kind === "cancelled") return;
      if (error.kind === "unavailable") { onUnavailable(); return; }
      if (error.kind === "unauthorized" || error.kind === "lesson_not_unlocked") { onLocked(); return; }
      if (error.kind === "question_not_in_lesson") setStaleQuestion(true);
      dispatch({ type: "check-failed", message: error.kind === "network" || error.kind === "question_not_in_lesson" || error.kind === "invalid_answer" ? error.message : "Chưa kiểm tra được câu này. Vui lòng thử lại." });
    }
  };

  if (state.phase === "done" || !question) {
    return <div className={assessmentStyles.page}>
      <PracticeSummaryView state={state} lessonTitle={lessonTitle} lessonHref={lessonHref} assessmentHref={assessmentHref} busy={busy} onAgain={onAgain} headingRef={doneRef} />
    </div>;
  }

  const locked = state.phase !== "answering";
  return <div className={assessmentStyles.page}>
    <header className={assessmentStyles.head}>
      <Link href={lessonHref} className={assessmentStyles.backLink}><ArrowLeft size={16} aria-hidden="true" />Về bài học</Link>
      <p className={assessmentStyles.lessonTitle}>{lessonTitle}</p>
      <div className={assessmentStyles.headRow}>
        <p className={assessmentStyles.counter}>Câu {state.index + 1}/{total}</p>
        <p className={styles.badge}>{PRACTICE_BADGE}</p>
      </div>
    </header>
    <section className={assessmentStyles.panel} aria-labelledby="practice-question-heading">
      <h2 id="practice-question-heading" ref={promptRef} tabIndex={-1} className={assessmentStyles.prompt}>{question.promptVi}</h2>
      {question.promptJa && <p className={assessmentStyles.promptJa} lang="ja">{question.promptJa}</p>}
      <fieldset className={styles.lockable} disabled={locked} aria-busy={state.phase === "checking"}>
        <legend className={styles.srOnly}>Câu trả lời của bạn</legend>
        <QuestionBody key={`${question.questionId}:${state.attempt}`} question={question} answer={state.answer} onChange={(answer) => dispatch({ type: "answer", answer })} />
      </fieldset>
      {state.error && <p className={assessmentStyles.errorText} role="alert">{state.error}</p>}
      {staleQuestion && <button type="button" className={assessmentStyles.linkButton} onClick={onAgain}>Tải lại phần luyện tập</button>}
      <FeedbackPanel state={state} headingRef={feedbackRef} />
    </section>
    <div className={assessmentStyles.navRow}>
      {state.phase === "feedback"
        ? <>
          <button type="button" className={assessmentStyles.secondaryAction} onClick={() => dispatch({ type: "retry" })}>Thử lại câu này</button>
          <button type="button" className={assessmentStyles.primaryAction} onClick={() => dispatch({ type: "next" })}>Câu tiếp theo<ArrowRight size={16} aria-hidden="true" /></button>
        </>
        : <button type="button" className={assessmentStyles.primaryAction} disabled={!canCheck(state)} onClick={() => void check()}>{state.phase === "checking" ? "Đang kiểm tra…" : "Kiểm tra"}</button>}
    </div>
  </div>;
}
