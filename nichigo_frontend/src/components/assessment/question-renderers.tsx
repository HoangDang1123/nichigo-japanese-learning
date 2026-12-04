"use client";

import * as React from "react";
import type { Answer, KeyedText, PublicQuestion } from "../../api/assessment";
import { matchTap, orderAdd, orderRemove, pairNumber, splitBlank, type MatchingState } from "./assessment-model";
import { KanaInput } from "./kana-input";
import styles from "./assessment.module.css";

export interface RendererProps<K extends PublicQuestion["kind"]> {
  question: Extract<PublicQuestion, { kind: K }>;
  answer: Answer | undefined;
  onChange: (answer: Answer) => void;
}

const textOf = (list: KeyedText[], key: string) => list.find((o) => o.key === key)?.text ?? "";

export function SingleChoice({ question, answer, onChange }: RendererProps<"single_choice">) {
  const chosen = answer && "optionKey" in answer ? answer.optionKey : null;
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const move = (from: number, step: number) => {
    const to = (from + step + question.options.length) % question.options.length;
    refs.current[to]?.focus();
    onChange({ optionKey: question.options[to].key });
  };
  return <div role="radiogroup" aria-label="Chọn một đáp án" className={styles.optionList}>
    {question.options.map((o, i) => {
      const selected = chosen === o.key;
      return <button key={o.key} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={selected}
        tabIndex={selected || (chosen === null && i === 0) ? 0 : -1} lang="ja"
        className={`${styles.optionCard} ${selected ? styles.optionSelected : ""}`}
        onClick={() => onChange({ optionKey: o.key })}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); move(i, 1); }
          else if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); move(i, -1); }
        }}>
        <span className={styles.optionMark} aria-hidden="true">{selected ? "●" : "○"}</span>
        <span className={styles.optionText}>{o.text}</span>
      </button>;
    })}
  </div>;
}

export function MatchingPairs({ question, answer, onChange }: RendererProps<"matching_pairs">) {
  const pairs = answer && "pairs" in answer ? answer.pairs : [];
  const [selectedLeft, setSelectedLeft] = React.useState<string | null>(null);
  const state: MatchingState = { pairs, selectedLeft };
  const tap = (side: "left" | "right", key: string) => {
    const next = matchTap(state, side, key);
    setSelectedLeft(next.selectedLeft);
    if (next.pairs !== pairs) onChange({ pairs: next.pairs });
  };
  const column = (side: "left" | "right", items: KeyedText[], other: KeyedText[]) => <ul className={styles.matchColumn} aria-label={side === "left" ? "Cột trái" : "Cột phải"}>
    {items.map((item) => {
      const n = pairNumber(pairs, side, item.key);
      const partner = n === null ? null : textOf(other, side === "left" ? pairs[n - 1].rightKey : pairs[n - 1].leftKey);
      const selecting = side === "left" && selectedLeft === item.key;
      const label = n !== null ? `${item.text}, đã ghép số ${n} với ${partner}. Nhấn để bỏ ghép` : selecting ? `${item.text}, đang chọn. Chọn một thẻ bên phải để ghép` : item.text;
      return <li key={item.key}>
        <button type="button" lang="ja" aria-pressed={n !== null || selecting} aria-label={label}
          className={`${styles.matchCard} ${n !== null ? styles[`pair${((n - 1) % 6) + 1}` as keyof typeof styles] : ""} ${selecting ? styles.matchSelecting : ""}`}
          onClick={() => tap(side, item.key)}>
          <span className={styles.matchText}>{item.text}</span>
          {n !== null && <span className={styles.pairBadge} aria-hidden="true">{n}</span>}
        </button>
      </li>;
    })}
  </ul>;
  return <div>
    <p className={styles.helper}>Chạm một thẻ bên trái, rồi chạm thẻ bên phải để ghép. Chạm thẻ đã ghép để bỏ ghép.</p>
    <div className={styles.matchGrid}>{column("left", question.pairsLeft, question.pairsRight)}{column("right", question.pairsRight, question.pairsLeft)}</div>
  </div>;
}

export function FillBlank({ question, answer, onChange }: RendererProps<"fill_blank">) {
  const { before, after } = splitBlank(question.textJa);
  const id = React.useId();
  const options = question.options;
  const chosenKey = answer && "optionKey" in answer ? answer.optionKey : null;
  const text = answer && "text" in answer ? answer.text : "";
  const filled = options ? (chosenKey ? textOf(options, chosenKey) : "") : text;
  const sentence = <p className={styles.sentence} lang="ja">
    {before}<span className={`${styles.blank} ${filled ? styles.blankFilled : ""}`} role="img" aria-label={filled ? `Chỗ trống đã điền: ${filled}` : "Chỗ trống"}>{filled || " "}</span>{after}
  </p>;
  if (options) {
    return <div>{sentence}
      <div role="radiogroup" aria-label="Chọn từ điền vào chỗ trống" className={styles.chipRow}>
        {options.map((o) => <button key={o.key} type="button" role="radio" aria-checked={chosenKey === o.key} lang="ja"
          className={`${styles.chip} ${chosenKey === o.key ? styles.chipSelected : ""}`} onClick={() => onChange({ optionKey: o.key })}>{o.text}</button>)}
      </div>
    </div>;
  }
  return <div>{sentence}<KanaInput id={id} label="Điền vào chỗ trống bằng kana" value={text} onChange={(value) => onChange({ text: value })} /></div>;
}

export function Ordering({ question, answer, onChange }: RendererProps<"ordering">) {
  const order = answer && "order" in answer ? answer.order : [];
  const bank = question.segments.filter((s) => !order.includes(s.key));
  return <div>
    <p className={styles.helper}>Chạm các mảnh theo đúng thứ tự. Chạm mảnh trên dòng đáp án để trả về.</p>
    <p className={styles.helperStrong} id={`${question.questionId}-line`}>Thứ tự của bạn</p>
    <ol className={styles.answerLine} aria-labelledby={`${question.questionId}-line`} lang="ja">
      {order.length === 0 && <li className={styles.answerEmpty}>Chưa chọn mảnh nào</li>}
      {order.map((key, i) => <li key={key}>
        <button type="button" className={`${styles.segment} ${styles.segmentPlaced}`} aria-label={`Vị trí ${i + 1}: ${textOf(question.segments, key)}. Nhấn để trả về`}
          onClick={() => onChange({ order: orderRemove(order, key) })}><span className={styles.segmentIndex} aria-hidden="true">{i + 1}</span>{textOf(question.segments, key)}</button>
      </li>)}
    </ol>
    <p className={styles.assembled} lang="ja" aria-live="polite">{order.map((k) => textOf(question.segments, k)).join(" ")}</p>
    <p className={styles.helperStrong}>Các mảnh</p>
    <ul className={styles.bank} lang="ja" aria-label="Các mảnh còn lại">
      {bank.map((s) => <li key={s.key}><button type="button" className={styles.segment} onClick={() => onChange({ order: orderAdd(order, s.key) })}>{s.text}</button></li>)}
      {bank.length === 0 && <li className={styles.answerEmpty}>Đã dùng hết các mảnh</li>}
    </ul>
  </div>;
}

export function TypedAnswer({ answer, onChange }: RendererProps<"typed_answer">) {
  const id = React.useId();
  return <KanaInput id={id} label="Câu trả lời của bạn (kana)" value={answer && "text" in answer ? answer.text : ""} onChange={(value) => onChange({ text: value })} />;
}

/** Dispatches on the question kind; every renderer emits exactly the contract `Answer` shape of its kind. */
export function QuestionBody({ question, answer, onChange }: { question: PublicQuestion; answer: Answer | undefined; onChange: (answer: Answer) => void }) {
  switch (question.kind) {
    case "single_choice": return <SingleChoice question={question} answer={answer} onChange={onChange} />;
    case "matching_pairs": return <MatchingPairs question={question} answer={answer} onChange={onChange} />;
    case "fill_blank": return <FillBlank question={question} answer={answer} onChange={onChange} />;
    case "ordering": return <Ordering question={question} answer={answer} onChange={onChange} />;
    case "typed_answer": return <TypedAnswer question={question} answer={answer} onChange={onChange} />;
  }
}
