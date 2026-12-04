import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

// CSS Modules are not bundled by the Node test runner: answer stylesheet requests in memory.
const internals = Module as unknown as { _load: (...a: unknown[]) => unknown };
const originalLoad = internals._load;
const classNameProxy = new Proxy({}, { get: (_t, key) => (key === "__esModule" ? false : String(key)) });
internals._load = function (request: unknown, ...rest: unknown[]) {
  if (String(request).endsWith(".css")) return classNameProxy;
  return originalLoad.call(this, request, ...rest);
};

const publicDir = join(process.cwd(), "public", "licenses");
const read = (name: string) => readFileSync(join(publicDir, name), "utf8");

test("LICENSES: notice, upstream copyright lines, modification statement and publication links", async () => {
  const { LicensesContent } = await import("./licenses-content");
  const html = renderToStaticMarkup(<LicensesContent lgplText="LGPL TEXT" gplText="GPL TEXT" />);
  assert.match(html, /Giấy phép và ghi công/);
  assert.match(html, /Dữ liệu nét viết Kana \(AnimCJK\)/);
  assert.match(html, /GNU Lesser General Public License/);
  assert.match(html, /phiên bản 3 hoặc bất kỳ phiên bản mới hơn/);
  // upstream notices exactly as in the vendored files (the & is HTML-escaped in markup)
  assert.ok(html.includes("AnimCJK project - Copyright 2016-2026 - FM&amp;SH"));
  assert.ok(html.includes("AnimCJK 2016-2026 Copyright FM-SH, https://github.com/parsimonhi/animCJK"));
  assert.match(html, /scripts\/kana-strokes\/convert-animcjk\.mjs/);
  assert.match(html, /không đơn giản hóa/);
  assert.ok(html.includes('href="https://github.com/HoangDang1123/nichigo-japanese-learning/tree/main/nichigo_frontend/src/data/kana-strokes"'));
  assert.ok(html.includes('href="https://github.com/HoangDang1123/nichigo-japanese-learning/tree/main/nichigo_frontend/scripts/kana-strokes/convert-animcjk.mjs"'));
  assert.ok(html.includes('href="https://github.com/parsimonhi/animCJK"'));
});

test("LICENSES: links to both licence files, collapsible texts, English text is binding", async () => {
  const { LicensesContent } = await import("./licenses-content");
  const html = renderToStaticMarkup(<LicensesContent lgplText="LGPL TEXT" gplText="GPL TEXT" />);
  assert.ok(html.includes('href="/licenses/LGPL-3.0.txt"'));
  assert.ok(html.includes('href="/licenses/GPL-3.0.txt"'));
  assert.equal((html.match(/<details/g) ?? []).length, 2);
  assert.match(html, /<details[^>]*data-license="lgpl"[^>]*><summary>[^<]*<\/summary><pre[^>]*>LGPL TEXT<\/pre>/);
  assert.match(html, /<pre[^>]*>GPL TEXT<\/pre>/);
  assert.match(html, /Bản tiếng Anh của văn bản giấy phép là bản có giá trị pháp lý/);
});

test("LICENSES: shipped licence copies exist and are the real GNU texts", () => {
  assert.match(read("LGPL-3.0.txt"), /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 3/);
  assert.match(read("GPL-3.0.txt"), /GNU GENERAL PUBLIC LICENSE\s+Version 3/);
});

test("LICENSES: copyright line matches the vendored upstream COPYING.txt", () => {
  const copying = readFileSync(
    join(process.cwd(), "src", "data", "kana-strokes", "source", "animcjk-c63765b", "COPYING.txt"), "utf8");
  assert.ok(copying.includes("AnimCJK project - Copyright 2016-2026 - FM&SH"));
});
