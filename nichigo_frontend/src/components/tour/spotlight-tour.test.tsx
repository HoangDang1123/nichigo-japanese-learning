import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module, { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  TOUR_STEPS, TOUR_STORAGE_KEY, filterAvailableSteps, nextAvailableIndex, progressText, readTourSeen, shouldAutoStart, tourButtons, writeTourSeen,
  type TourStorage,
} from "./tour-logic";
import { TOUR_ARROW_INSET, TOUR_GAP, TOUR_MARGIN, placeTourPopover } from "./tour-position";

// CSS Modules are not resolvable by the Node test runner; classes are mapped to their own names (same approach as learning-term.test.tsx).
type ModuleInternals = { _load: (...a: unknown[]) => unknown };
const internals = Module as unknown as ModuleInternals;
const originalLoad = internals._load;
const classNameProxy = new Proxy({}, { get: (_t, key) => (key === "__esModule" ? false : String(key)) });
internals._load = function (request: unknown, ...rest: unknown[]) {
  if (String(request).endsWith(".css")) return classNameProxy;
  return originalLoad.call(this, request, ...rest);
};
const testRequire = createRequire(__filename);
const { TourPopoverView } = testRequire("./tour-popover") as typeof import("./tour-popover");

const noop = () => {};
const present = (ids: string[]) => (step: { id: string }) => ids.includes(step.id);
const ALL = TOUR_STEPS.map((step) => step.id);

function memoryStorage(initial: Record<string, string> = {}): TourStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (key) => (key in data ? data[key] : null), setItem: (key, value) => { data[key] = value; } };
}
const brokenStorage: TourStorage = { getItem() { throw new Error("blocked"); }, setItem() { throw new Error("quota"); } };

function render(index: number, total: number, placement: Parameters<typeof TourPopoverView>[0]["placement"] = null) {
  return renderToStaticMarkup(<TourPopoverView title="Tiêu đề" body="Nội dung" index={index} total={total} placement={placement}
    onBack={noop} onNext={noop} onFinish={noop} onSkip={noop} />);
}

test("steps: five approved steps with Vietnamese copy and the approved order", () => {
  assert.deepEqual(TOUR_STEPS.map((s) => s.id), ["path", "skills", "quota", "theme", "account"]);
  assert.equal(TOUR_STEPS[0].body, "Học theo lộ trình: mỗi ga là một chương, đi từ dễ tới khó.");
  assert.equal(TOUR_STEPS[2].body, "Khách được mở 2 bài mới mỗi ngày; bài đã mở thì học lại thoải mái.");
  assert.equal(TOUR_STEPS[3].body, "Chọn giao diện sáng, tối hoặc theo hệ thống.");
  assert.equal(TOUR_STEPS[4].body, "Tạo tài khoản để giữ tiến độ học trên mọi thiết bị.");
  for (const step of TOUR_STEPS) assert.ok(step.title.trim() && step.body.trim() && step.target.trim());
});

test("filtering: a missing target skips that step; the Guest quota step is dropped when its indicator is absent", () => {
  const withoutQuota = filterAvailableSteps(TOUR_STEPS, false, present(ALL.filter((id) => id !== "quota")));
  assert.deepEqual(withoutQuota.map((s) => s.id), ["path", "skills", "theme", "account"]);
  assert.deepEqual(filterAvailableSteps(TOUR_STEPS, false, present(ALL)).map((s) => s.id), ALL);
});

test("filtering: nothing present yields no steps (the tour never opens), and signed-in visitors do not see Guest-only steps", () => {
  assert.deepEqual(filterAvailableSteps(TOUR_STEPS, false, present([])), []);
  assert.deepEqual(filterAvailableSteps(TOUR_STEPS, true, present(ALL)).map((s) => s.id), ["path", "skills", "theme"]);
});

test("navigation: skips steps whose target vanished and reports -1 when none remain", () => {
  const steps = TOUR_STEPS;
  const only = present(["path", "theme"]);
  assert.equal(nextAvailableIndex(steps, 0, 1, only), 3, "path -> theme skipping skills and quota");
  assert.equal(nextAvailableIndex(steps, 3, -1, only), 0, "theme -> path going back");
  assert.equal(nextAvailableIndex(steps, 3, 1, only), -1, "no step after theme: the tour closes");
  assert.equal(nextAvailableIndex(steps, 0, -1, only), -1, "nothing before the first step");
});

test("progress text shows the step number and total", () => {
  assert.equal(progressText(0, 5), "Bước 1/5");
  assert.equal(progressText(3, 4), "Bước 4/4");
});

test("buttons: first step has no Back, middle has Next, last shows Finish", () => {
  assert.deepEqual(tourButtons(0, 5), { showBack: false, primary: "next" });
  assert.deepEqual(tourButtons(2, 5), { showBack: true, primary: "next" });
  assert.deepEqual(tourButtons(4, 5), { showBack: true, primary: "finish" });
  assert.deepEqual(tourButtons(0, 1), { showBack: false, primary: "finish" }, "single-step tour");
});

test("popover markup: first step has Skip and Next but no Back or Finish", () => {
  const html = render(0, 3);
  assert.match(html, /Bước 1\/3/);
  assert.match(html, /Bỏ qua/);
  assert.match(html, /Tiếp theo/);
  assert.doesNotMatch(html, /Quay lại/);
  assert.doesNotMatch(html, /Hoàn tất/);
  assert.match(html, /role="dialog"/);
  assert.match(html, /aria-labelledby=/);
  assert.match(html, /aria-describedby=/);
});

test("popover markup: last step shows Back and Finish instead of Next", () => {
  const html = render(2, 3, { side: "bottom", left: 10, top: 20, arrowOffset: 40 });
  assert.match(html, /Bước 3\/3/);
  assert.match(html, /Quay lại/);
  assert.match(html, /Hoàn tất/);
  assert.doesNotMatch(html, /Tiếp theo/);
  assert.match(html, /data-side="bottom"/);
  assert.match(html, /--tour-arrow-offset:40px/);
});

test("storage gating: auto-start once; seen, skipped or completed tours do not auto-start again", () => {
  const storage = memoryStorage();
  assert.equal(readTourSeen(storage), "unseen");
  assert.equal(shouldAutoStart(readTourSeen(storage), false), true, "first visit starts");
  assert.equal(shouldAutoStart(readTourSeen(storage), true), false, "never twice in one page session");
  assert.equal(writeTourSeen(storage), true);
  assert.equal(storage.data[TOUR_STORAGE_KEY], "done");
  assert.equal(TOUR_STORAGE_KEY, "nichigo.tour.v1");
  assert.equal(readTourSeen(storage), "seen");
  assert.equal(shouldAutoStart(readTourSeen(storage), false), false, "a later visit stays quiet");
});

test("replay does not depend on the seen flag (the account menu starts the tour directly)", () => {
  const source = readFileSync(join(__dirname, "..", "..", "..", "src", "components", "tour", "spotlight-tour.tsx"), "utf8");
  const start = source.slice(source.indexOf("const start = React.useCallback"), source.indexOf("// Auto-start once"));
  assert.doesNotMatch(start, /readTourSeen|shouldAutoStart/, "start() ignores the seen flag");
  assert.match(source, /TOUR_REPLAY_EVENT/);
});

test("regression: sessionRef is synced in a layout effect declared before the measuring layout effect", () => {
  // Bug 2026-12-05: a passive useEffect sync left sessionRef null when the first step's layout effect called measure(),
  // so nothing was highlighted and the backdrop blocked the page. The Node runner has no DOM, so effect order is asserted on source.
  const source = readFileSync(join(__dirname, "..", "..", "..", "src", "components", "tour", "spotlight-tour.tsx"), "utf8");
  const sync = source.indexOf("sessionRef.current = session");
  const measuring = source.indexOf("// On each step:");
  assert.ok(sync !== -1 && measuring !== -1 && sync < measuring, "sync is declared before the measuring effect");
  assert.match(source.slice(source.lastIndexOf("\n", sync), sync), /React\.useLayoutEffect\(/, "sync is a layout effect, not a passive one");
  assert.doesNotMatch(source, /React\.useEffect\(\(\) => \{ sessionRef\.current = session/);
  const measureEffect = source.slice(measuring, source.indexOf("// Re-measure on resize"));
  assert.match(measureEffect, /requestAnimationFrame\(measure\)/, "a follow-up measure guards against a blocked page");
});

test("storage failure: reads and writes never throw; auto-start happens once per page session only", () => {
  assert.equal(readTourSeen(brokenStorage), "unavailable");
  assert.equal(readTourSeen(null), "unavailable");
  assert.equal(writeTourSeen(brokenStorage), false);
  assert.equal(writeTourSeen(null), false);
  assert.equal(shouldAutoStart("unavailable", false), true, "first page session still shows the tour");
  assert.equal(shouldAutoStart("unavailable", true), false, "but not again in the same session");
});

const viewport = { width: 1024, height: 768 };
const panel = { width: 320, height: 160 };

test("placement: preferred side is used and centred on the target when everything fits", () => {
  const p = placeTourPopover({ left: 400, top: 100, right: 500, bottom: 140 }, viewport, panel, "bottom");
  assert.equal(p.side, "bottom");
  assert.equal(p.left, 450 - 160);
  assert.equal(p.top, 140 + TOUR_GAP);
  assert.equal(p.arrowOffset, 160, "arrow points at the target centre");
});

test("placement: flips above when there is no room below", () => {
  const p = placeTourPopover({ left: 400, top: 700, right: 500, bottom: 740 }, viewport, panel, "bottom");
  assert.equal(p.side, "top");
  assert.equal(p.top, 700 - TOUR_GAP - panel.height);
});

test("placement: shifts into the viewport at the right edge and keeps the arrow on the target", () => {
  const p = placeTourPopover({ left: 960, top: 20, right: 1000, bottom: 60 }, viewport, panel, "bottom");
  assert.equal(p.side, "bottom");
  assert.equal(p.left, viewport.width - panel.width - TOUR_MARGIN);
  assert.equal(p.arrowOffset, 980 - p.left);
  assert.ok(p.left + panel.width <= viewport.width - TOUR_MARGIN);
});

test("placement: shifts at the left edge and clamps the arrow inside the popover", () => {
  const p = placeTourPopover({ left: 0, top: 20, right: 4, bottom: 60 }, viewport, panel, "bottom");
  assert.equal(p.left, TOUR_MARGIN);
  assert.equal(p.arrowOffset, TOUR_ARROW_INSET, "arrow stays inside the rounded corner");
});

test("placement: a sidebar link prefers the right side; on a narrow phone it falls back to bottom", () => {
  const sidebar = { left: 16, top: 200, right: 240, bottom: 244 };
  const wide = placeTourPopover(sidebar, viewport, panel, "right");
  assert.equal(wide.side, "right");
  assert.equal(wide.left, 240 + TOUR_GAP);
  assert.equal(wide.top, 222 - panel.height / 2);
  const phone = { width: 360, height: 640 };
  const narrow = placeTourPopover(sidebar, phone, { width: 336, height: 160 }, "right");
  assert.equal(narrow.side, "bottom");
  assert.ok(narrow.left >= TOUR_MARGIN && narrow.left + 336 <= phone.width - TOUR_MARGIN);
});

test("placement: vertical shift keeps a side popover inside the viewport", () => {
  const p = placeTourPopover({ left: 16, top: 740, right: 240, bottom: 764 }, viewport, panel, "right");
  assert.equal(p.side, "right");
  assert.equal(p.top, viewport.height - panel.height - TOUR_MARGIN);
  assert.equal(p.arrowOffset, panel.height - TOUR_ARROW_INSET, "arrow clamped to the popover edge when the target is below it");
});

test("placement: with no room anywhere the roomiest side is used and the popover stays inside a tiny viewport", () => {
  const tiny = { width: 200, height: 200 };
  const p = placeTourPopover({ left: 90, top: 90, right: 110, bottom: 110 }, tiny, { width: 176, height: 150 }, "bottom");
  assert.ok(p.left >= TOUR_MARGIN && p.top >= TOUR_MARGIN);
});

test("wiring: the real elements carry the data-tour anchors and the shell mounts the tour", () => {
  const read = (...parts: string[]) => readFileSync(join(__dirname, "..", "..", "..", "src", "components", ...parts), "utf8");
  assert.match(read("layout", "desktop-sidebar.tsx"), /data-tour=\{tourTarget\(item\.href\)\}/);
  assert.match(read("layout", "desktop-sidebar.tsx"), /"\/learn" \? "nav-learn"/);
  assert.match(read("layout", "desktop-sidebar.tsx"), /"\/skills" \? "nav-skills"/);
  assert.match(read("layout", "mobile-nav.tsx"), /data-tour="menu-button"/);
  assert.match(read("theme-switcher.tsx"), /data-tour="theme-switcher"/);
  assert.match(read("account", "account-menu.tsx"), /data-tour="account"/);
  assert.match(read("account", "account-menu.tsx"), /Xem lại hướng dẫn/);
  assert.match(read("account", "guest-usage.tsx"), /data-tour="guest-quota"/);
  assert.match(read("layout", "app-shell.tsx"), /<SpotlightTour /);
});
