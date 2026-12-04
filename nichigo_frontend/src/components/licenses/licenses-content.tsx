import * as React from "react";
import styles from "./licenses-content.module.css";

const REPO = "https://github.com/HoangDang1123/nichigo-japanese-learning/tree/main/nichigo_frontend";
export const ANIMCJK_URL = "https://github.com/parsimonhi/animCJK";
export const DATA_URL = `${REPO}/src/data/kana-strokes`;
export const SCRIPT_URL = `${REPO}/scripts/kana-strokes/convert-animcjk.mjs`;
export const LGPL_FILE = "/licenses/LGPL-3.0.txt";
export const GPL_FILE = "/licenses/GPL-3.0.txt";

/** Upstream notices, copied exactly from the vendored AnimCJK files (COPYING.txt and the SVG file header). */
export const COPYING_LINE = "AnimCJK project - Copyright 2016-2026 - FM&SH";
export const SVG_HEADER_LINE = "AnimCJK 2016-2026 Copyright FM-SH, https://github.com/parsimonhi/animCJK";

interface Props {
  lgplText: string;
  gplText: string;
}

function External({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>;
}

export function LicensesContent({ lgplText, gplText }: Props) {
  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Giấy phép và ghi công</h1>

      <section className={styles.section} aria-labelledby="licenses-animcjk">
        <h2 id="licenses-animcjk" className={styles.heading}>Dữ liệu nét viết Kana (AnimCJK)</h2>
        <p>
          Phần hướng dẫn thứ tự nét viết Kana của NichiGo dùng dữ liệu được chuyển đổi từ dự án{" "}
          <External href={ANIMCJK_URL}>AnimCJK</External>, được cấp phép theo GNU Lesser General Public License
          (LGPL) phiên bản 3 hoặc bất kỳ phiên bản mới hơn.
        </p>
        <p>Thông báo bản quyền gốc từ dự án AnimCJK, giữ nguyên như trong các tệp được đính kèm:</p>
        <blockquote className={styles.notice} data-licenses-copyright>
          <p lang="en">{COPYING_LINE}</p>
          <p lang="en">{SVG_HEADER_LINE}</p>
        </blockquote>
        <h3 className={styles.subheading}>Các thay đổi đã thực hiện</h3>
        <p>
          NichiGo đã chuyển các tệp SVG Kana của AnimCJK sang định dạng JSON bằng tập lệnh{" "}
          <External href={SCRIPT_URL}><code>scripts/kana-strokes/convert-animcjk.mjs</code></External>. Dữ liệu đường
          viền nét, đường trung tâm (median), thứ tự nét và hệ tọa độ 1024×1024 được sao chép nguyên vẹn, không đổi
          tỷ lệ và không đơn giản hóa. Các phần đường viền của cùng một nét bị AnimCJK tách ra được gộp lại thành một
          nét. NichiGo tự tính thêm vị trí số thứ tự nét, mũi tên hướng bắt đầu và điểm kết thúc nét; đây không phải
          dữ liệu của AnimCJK. Các tệp SVG gốc không bị sửa đổi.
        </p>
        <h3 className={styles.subheading}>Nơi công bố dữ liệu và mã nguồn</h3>
        <ul className={styles.list}>
          <li><External href={DATA_URL}>Dữ liệu đã chuyển đổi, SVG gốc và thông báo giấy phép của AnimCJK</External></li>
          <li><External href={SCRIPT_URL}>Tập lệnh chuyển đổi (convert-animcjk.mjs)</External></li>
          <li><External href={ANIMCJK_URL}>Dự án AnimCJK gốc</External></li>
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="licenses-texts">
        <h2 id="licenses-texts" className={styles.heading}>Văn bản giấy phép</h2>
        <p>
          Bản tiếng Anh của văn bản giấy phép là bản có giá trị pháp lý. Mở tệp văn bản:{" "}
          <a href={LGPL_FILE} target="_blank" rel="noopener noreferrer">GNU LGPL 3.0</a>,{" "}
          <a href={GPL_FILE} target="_blank" rel="noopener noreferrer">GNU GPL 3.0</a>.
        </p>
        <details className={styles.details} data-license="lgpl">
          <summary>GNU Lesser General Public License, phiên bản 3 (LGPL-3.0)</summary>
          <pre className={styles.text} lang="en" tabIndex={0}>{lgplText}</pre>
        </details>
        <details className={styles.details} data-license="gpl">
          <summary>GNU General Public License, phiên bản 3 (GPL-3.0)</summary>
          <pre className={styles.text} lang="en" tabIndex={0}>{gplText}</pre>
        </details>
      </section>
    </div>
  );
}
