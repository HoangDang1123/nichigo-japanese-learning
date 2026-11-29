import type { LessonItemContentDto } from "../../api/learning-path";
import { itemView } from "./lesson-reader-data";
import styles from "./lesson-reader.module.css";

/** One Lesson Item. Only published fields are shown; missing optional fields are simply omitted, never filled in. */
export function LessonItem({ content }: { content: LessonItemContentDto }) {
  const view = itemView(content);
  switch (view.type) {
    case "vocabulary":
      return <article className={styles.card} aria-label={view.surface}>
        <p className={styles.ja} lang="ja">{view.surface}</p>
        {view.reading && <p className={styles.reading} lang="ja">{view.reading}</p>}
        {view.meaning && <p className={styles.meaning}>{view.meaning}</p>}
        {view.usage && <p className={styles.usage}><strong>Cách dùng:</strong> {view.usage}</p>}
      </article>;
    case "dialogue":
      return <article className={styles.card} aria-label="Hội thoại">
        <span className={styles.kind}>Hội thoại</span>
        <ol className={styles.turns}>
          {view.turns.map((turn, index) => <li className={styles.turn} key={index}>
            <span className={styles.speaker}>{turn.speaker}:</span>
            <div className={styles.turnText}>
              <p className={styles.turnJa} lang="ja">{turn.textJa}</p>
              {turn.translationVi && <p className={styles.turnVi}>— {turn.translationVi}</p>}
            </div>
          </li>)}
        </ol>
      </article>;
    case "example":
      return <article className={styles.card}>
        <span className={styles.kind}>Ví dụ</span>
        <p className={styles.ja} lang="ja">{view.textJa}</p>
        {view.translationVi && <p className={styles.meaning}>{view.translationVi}</p>}
        {view.note && <p className={styles.usage}>{view.note}</p>}
      </article>;
    case "grammar":
      return <article className={styles.card}>
        <span className={styles.kind}>Ngữ pháp</span>
        <p className={styles.ja} lang="ja">{view.pattern}</p>
        {view.explanation && <p className={styles.meaning}>{view.explanation}</p>}
        {view.usage && <p className={styles.usage}><strong>Cách dùng:</strong> {view.usage}</p>}
      </article>;
    case "kana":
      return <article className={styles.card}>
        <span className={styles.kind}>Kana</span>
        <p className={styles.ja} lang="ja">{view.glyph}</p>
        {view.reading && <p className={styles.reading}>{view.reading}</p>}
      </article>;
    case "kanji":
      return <article className={styles.card}>
        <span className={styles.kind}>Kanji</span>
        <p className={styles.ja} lang="ja">{view.glyph}</p>
        {view.meaning && <p className={styles.meaning}>{view.meaning}</p>}
        {view.readings.length > 0 && <p className={styles.reading} lang="ja">{view.readings.join("、")}</p>}
      </article>;
    default:
      return <article className={styles.card}>
        {view.textJa && <p className={styles.ja} lang="ja">{view.textJa}</p>}
        {view.textVi && <p className={styles.meaning}>{view.textVi}</p>}
      </article>;
  }
}
