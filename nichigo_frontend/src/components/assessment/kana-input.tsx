"use client";

import * as React from "react";
import { applyKanaKey, KANA_HINT, KANA_ROWS, type KanaScript } from "./assessment-model";
import styles from "./assessment.module.css";

export interface KanaPadProps { script: KanaScript; onScript: (script: KanaScript) => void; onKey: (key: string | "backspace") => void }

/** On-screen kana pad (DELEGATED — PENDING PO REVIEW): hiragana / katakana tabs, real buttons with accessible names. */
export function KanaPad({ script, onScript, onKey }: KanaPadProps) {
  const rows = KANA_ROWS[script];
  /* Pointer presses keep focus where it is (the input keeps its caret and no mobile keyboard pops up). */
  return <div className={styles.kanaPad} onMouseDown={(e) => e.preventDefault()}>
    <div className={styles.kanaTabs} role="group" aria-label="Loại chữ kana">
      {(["hiragana", "katakana"] as const).map((s) => <button key={s} type="button" className={styles.kanaTab} aria-pressed={script === s} onClick={() => onScript(s)}>
        {s === "hiragana" ? "Hiragana" : "Katakana"}
      </button>)}
    </div>
    <div className={styles.kanaGrid} role="group" aria-label={`Bàn phím ${script === "hiragana" ? "hiragana" : "katakana"}`}>
      {rows.flatMap((row, r) => row.map((ch, c) => ch === ""
        ? <span key={`${r}-${c}`} aria-hidden="true" />
        : <button key={`${r}-${c}`} type="button" lang="ja" className={styles.kanaKey} onClick={() => onKey(ch)}>{ch}</button>))}
    </div>
    <div className={styles.kanaActions}>
      <button type="button" className={styles.kanaKey} onClick={() => onKey(" ")} aria-label="Dấu cách">␣ Dấu cách</button>
      <button type="button" className={styles.kanaKey} onClick={() => onKey("backspace")} aria-label="Xóa ký tự trước">⌫ Xóa</button>
    </div>
  </div>;
}

export interface KanaInputProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  id: string;
  /** Rendered inline in a sentence (blank slot) instead of a full-width field. */
  compact?: boolean;
}

/** Text input for kana answers: the device IME and typing still work; the pad is open by default and collapsible. */
export function KanaInput({ value, onChange, label, id, compact = false }: KanaInputProps) {
  const [open, setOpen] = React.useState(true);
  const [script, setScript] = React.useState<KanaScript>("hiragana");
  const inputRef = React.useRef<HTMLInputElement>(null);
  const caret = React.useRef<number | null>(null);
  const padId = `${id}-pad`;

  React.useLayoutEffect(() => {
    if (caret.current === null || !inputRef.current) return;
    const at = caret.current;
    caret.current = null;
    inputRef.current.setSelectionRange(at, at);
  }, [value]);

  const press = (key: string | "backspace") => {
    const el = inputRef.current;
    const next = applyKanaKey(value, el?.selectionStart ?? value.length, el?.selectionEnd ?? value.length, key);
    caret.current = next.caret;
    onChange(next.value);
  };

  return <div className={compact ? styles.kanaFieldCompact : styles.kanaField}>
    <label htmlFor={id} className={styles.kanaLabel}>{label}</label>
    <input ref={inputRef} id={id} type="text" lang="ja" className={styles.kanaInput} value={value} onChange={(e) => onChange(e.target.value)}
      autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} aria-describedby={`${id}-hint`} />
    <p id={`${id}-hint`} className={styles.kanaHint}>{KANA_HINT}</p>
    <button type="button" className={styles.kanaToggle} aria-expanded={open} aria-controls={padId} onClick={() => setOpen((o) => !o)}>
      {open ? "Ẩn bàn phím kana" : "Hiện bàn phím kana"}
    </button>
    <div id={padId} hidden={!open}>{open && <KanaPad script={script} onScript={setScript} onKey={press} />}</div>
  </div>;
}
