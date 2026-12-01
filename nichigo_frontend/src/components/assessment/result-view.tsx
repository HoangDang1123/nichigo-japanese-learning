"use client";

import * as React from "react";
import Link from "next/link";
import type { AttemptResult, PublicQuestion } from "../../api/assessment";
import { describeAnswer, PASS_PERCENT } from "./assessment-model";
import styles from "./assessment.module.css";

function AnswerLines({ label, lines, tone }: { label: string; lines: string[] | null; tone?: "good" | "bad" }) {
  return <div className={styles.reviewAnswer}>
    <dt>{label}</dt>
    <dd className={tone === "good" ? styles.good : tone === "bad" ? styles.bad : undefined} lang="ja">
      {lines === null ? <span className={styles.muted}>Không hiển thị được trên thiết bị này</span>
        : lines.length === 0 ? <span className={styles.muted}>Chưa trả lời</span>
        : lines.map((l, i) => <span key={i} className={styles.answerLineText}>{l}</span>)}
    </dd>
  </div>;
}

export interface ResultViewProps {
  result: AttemptResult;
  /** Question snapshot (prompts and option texts). Null when this device never saw the attempt. */
  questions: PublicQuestion[] | null;
  lessonTitle: string;
  lessonHref: string;
  nextHref: string | null;
  nextTitle: string | null;
  busy: boolean;
  onRetry: () => void;
}

export function ResultView({ result, questions, lessonTitle, lessonHref, nextHref, nextTitle, busy, onRetry }: ResultViewProps) {
  const score = Math.round(result.scorePercent);
  const headingRef = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { headingRef.current?.focus(); }, []);
  const byId = new Map((questions ?? []).map((q) => [q.questionId, q] as const));
  return <div className={styles.page}>
    <section className={styles.resultHead} aria-labelledby="result-heading">
      <h1 id="result-heading" ref={headingRef} tabIndex={-1} className={styles.resultTitle}>Kết quả: {lessonTitle}</h1>
      <p className={styles.score} aria-label={`Điểm ${score} phần trăm`}>{score}%</p>
      <p className={`${styles.badge} ${result.passed ? styles.badgePass : styles.badgeFail}`}>{result.passed ? "Đạt" : `Chưa đạt – cần ${PASS_PERCENT}%`}</p>
      <p className={styles.summaryLine}>Đúng {result.correctCount}/{result.total} câu.</p>
      <p className={styles.encourage}>{result.passed
        ? "Bạn làm rất tốt! Hãy xem lại lời giải để nhớ chắc hơn."
        : "Không sao cả, bạn có thể làm lại bao nhiêu lần tùy ý và không bị trừ gì. Hãy xem lời giải bên dưới rồi thử lại với bộ câu mới."}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.primaryAction} disabled={busy} onClick={onRetry}>{busy ? "Đang tạo bài mới…" : "Làm lại (bộ câu mới)"}</button>
        <Link href={lessonHref} className={styles.secondaryAction}>Về bài học</Link>
        {nextHref && <Link href={nextHref} className={styles.secondaryAction}>Bài tiếp theo{nextTitle ? `: ${nextTitle}` : ""}</Link>}
      </div>
    </section>
    <section aria-labelledby="review-heading" className={styles.reviewList}>
      <h2 id="review-heading" className={styles.sectionTitle}>Xem lại từng câu</h2>
      {result.questions.map((q, i) => {
        const question = byId.get(q.questionId);
        const prompt = question?.promptVi ?? q.promptVi;
        return <details key={q.questionId} className={styles.reviewItem}>
          <summary>
            <span className={`${styles.reviewMark} ${q.correct ? styles.good : styles.bad}`}>{q.correct ? "✓ Đúng" : "✗ Sai"}</span>
            <span>Câu {i + 1}{prompt ? `: ${prompt}` : ""}</span>
          </summary>
          <div className={styles.reviewBody}>
            {question?.kind === "fill_blank" && <p lang="ja" className={styles.reviewPrompt}>{question.textJa}</p>}
            {question?.promptJa && <p lang="ja" className={styles.reviewPrompt}>{question.promptJa}</p>}
            <dl>
              <AnswerLines label="Câu trả lời của bạn" lines={describeAnswer(question, q.yourAnswer)} tone={q.correct ? "good" : "bad"} />
              <AnswerLines label="Đáp án đúng" lines={describeAnswer(question, q.correctAnswer)} tone="good" />
            </dl>
            {q.explanationVi && <p className={styles.explanation}><strong>Giải thích:</strong> {q.explanationVi}</p>}
          </div>
        </details>;
      })}
    </section>
  </div>;
}
