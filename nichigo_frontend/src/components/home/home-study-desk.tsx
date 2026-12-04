import Link from "next/link";
import {
  ArrowRight, ArrowUpRight, BookOpen, ChartNoAxesColumn, Goal,
  Grid2X2, Languages, PencilLine, Play, Sparkles,
} from "lucide-react";
import type { AuthStatus } from "@/store/slices/auth-slice";
import { Skeleton, SkeletonRegion } from "../ui/skeleton";
import { RESUME_LABEL, assessmentProgressText, type HomeProgress } from "../progress/progress-model";
import styles from "./home.module.css";
import skeletonStyles from "./home-skeleton.module.css";

/** Only verified JPN-040/041 learning data (GET /progress matched to the published path) may populate this model. */
export type { HomeProgress };

/** loading: progress and path are being read; error: a read failed (retry offered); ready: `progress` is the result (null means nothing to show). */
export type HomeDataStatus = "loading" | "error" | "ready";

interface HomeStudyDeskProps {
  status: AuthStatus;
  authenticated: boolean;
  progress: HomeProgress | null;
  dataStatus?: HomeDataStatus;
  onRetry?: () => void;
}

const quickLinks = [
  { title: "Bảng chữ cái", subtitle: "Hiragana · Katakana", href: "/skills", icon: Languages, eyebrow: "KANA" },
  { title: "Từ vựng", subtitle: "Khám phá kỹ năng", href: "/skills", icon: BookOpen, eyebrow: "VOCAB" },
  { title: "Ngữ pháp", subtitle: "Mẫu câu và cấu trúc", href: "/skills", icon: Sparkles, eyebrow: "GRAMMAR" },
  { title: "Luyện tập", subtitle: "Bắt đầu từ lộ trình", href: "/learn", icon: PencilLine, eyebrow: "PRACTICE" },
] as const;

export function HomeStudyDesk({ status, authenticated, progress, dataStatus = "ready", onRetry }: HomeStudyDeskProps) {
  const data = dataStatus === "ready" ? progress : null;
  const dataLoading = dataStatus === "loading";
  const dataError = dataStatus === "error";
  const checking = status === "checking";
  const unavailable = status === "unavailable";
  const guest = status === "guest" || (status === "authenticated" && !authenticated);
  const resume = data?.resume;
  const assessments = data?.assessments ?? [];
  const completed = data?.completed ?? null;

  return (
    <div className={styles.home}>
      <header className={styles.welcome}>
        <span className={styles.welcomeDecoration} aria-hidden="true">✿</span>
        <p className={styles.japaneseGreeting} lang="ja">{authenticated ? "おかえりなさい！" : "ようこそ！"}</p>
        <h1>{authenticated ? "Chào mừng trở lại" : "Chào mừng đến NichiGo"}</h1>
        <span className={styles.welcomeRule} aria-hidden="true" />
        <p className={styles.welcomeNote}>
          {checking ? "Đang mở không gian học của bạn…"
            : unavailable ? "Bạn vẫn có thể khám phá nội dung học."
              : guest ? "Một góc học tiếng Nhật để bắt đầu theo nhịp riêng của bạn."
                : "Hôm nay, mình cùng học thêm một bước nhỏ nhé."}
        </p>
      </header>

      <div className={`${styles.topGrid} ${resume ? styles.topGridWithProgress : ""}`}>
        <section className={`${styles.panel} ${styles.resumePanel}`} aria-labelledby="resume-heading">
          <div className={styles.panelHeading}>
            <span className={styles.headingIcon}><Play size={18} fill="currentColor" aria-hidden="true" /></span>
            <h2 id="resume-heading">Tiếp tục học</h2>
          </div>
          {dataLoading ? (
            <SkeletonRegion label="Đang tải bài học gần đây…" className={styles.emptyBody}>
              <div className={skeletonStyles.stack} aria-hidden="true">
                <Skeleton variant="line" width="min(78%, 18rem)" height="1.4rem" />
                <Skeleton variant="line" width="min(55%, 12rem)" />
                <Skeleton variant="block" width="9rem" height="2.5rem" />
              </div>
            </SkeletonRegion>
          ) : dataError ? (
            <div className={styles.emptyBody} role="alert">
              <p className={styles.emptyTitle}>Chưa tải được tiến độ học tập</p>
              <p className={styles.muted}>Vui lòng kiểm tra kết nối và thử lại. Lộ trình vẫn dùng được trong lúc chờ.</p>
              {onRetry && <button type="button" className={styles.retryButton} onClick={onRetry}>Thử lại</button>}
            </div>
          ) : resume ? (
            <div className={styles.resumeBody}>
              <p className={styles.resumeTitle}>{resume.title}</p>
              <p className={styles.muted}>{resume.context}</p>
              {resume.chapter && resume.chapter.total > 0 && (
                <div className={styles.progressLine}>
                  <progress value={resume.chapter.done} max={resume.chapter.total} aria-label="Số bài đã hoàn thành trong chặng" />
                  <span>{resume.chapter.done} / {resume.chapter.total} bài trong chặng</span>
                </div>
              )}
              <Link className={styles.primaryLink} href={resume.href}>
                {RESUME_LABEL[resume.kind]} <ArrowRight size={17} aria-hidden="true" />
              </Link>
            </div>
          ) : (
            <div className={styles.emptyBody}>
              <p className={styles.emptyTitle}>
                {checking ? "Đang tải trạng thái học tập"
                  : unavailable ? "Chưa thể xem bài học gần đây"
                    : guest ? "Bắt đầu hành trình của bạn"
                      : "Chưa có bài học để tiếp tục"}
              </p>
              <p className={styles.muted}>
                {checking ? "Chúng tôi đang kiểm tra phiên đăng nhập."
                  : unavailable ? "Lộ trình vẫn có thể được khám phá trong lúc chờ dữ liệu học tập."
                    : guest ? "Khám phá lộ trình dành cho người mới bắt đầu."
                      : "Khi có dữ liệu học tập, bài học gần nhất sẽ xuất hiện ở đây."}
              </p>
              {!checking && (
                <Link className={styles.primaryLink} href="/learn">
                  Khám phá lộ trình <ArrowRight size={17} aria-hidden="true" />
                </Link>
              )}
            </div>
          )}
          {assessments.length > 0 && (
            <ul className={styles.assessmentList} aria-label="Bài kiểm tra đang làm dở">
              {assessments.map((item) => (
                <li key={item.key}>
                  <Link className={styles.assessmentLink} href={item.href}>
                    <span><strong>{assessmentProgressText(item.answered, item.total)}</strong><small>{item.title} · {item.context}</small></span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className={styles.panel} aria-labelledby="activity-heading">
          <div className={styles.panelHeading}>
            <ChartNoAxesColumn className={styles.sectionIcon} size={24} aria-hidden="true" />
            <h2 id="activity-heading">Tiến độ học tập</h2>
            {!completed && <span className={styles.periodLabel}>7 ngày gần đây</span>}
          </div>
          {dataLoading ? (
            <SkeletonRegion label="Đang tải tiến độ học tập…" className={skeletonStyles.stack}>
              <Skeleton variant="line" width="70%" height="1.4rem" /><Skeleton variant="block" height="0.5rem" /><Skeleton variant="line" width="40%" />
            </SkeletonRegion>
          ) : completed ? (
            <div className={styles.completedBody}>
              <p className={styles.completedCount}><strong>{completed.done}</strong> / {completed.total} bài đã hoàn thành</p>
              <progress className={styles.completedBar} value={completed.done} max={completed.total} aria-label="Số bài đã hoàn thành" />
              <Link className={styles.textLink} href="/progress">Xem tiến độ <ArrowRight size={15} aria-hidden="true" /></Link>
            </div>
          ) : (
            <div className={styles.activityEmpty}>
              {!checking && !unavailable && (
                <span className={styles.emptyWeek} aria-hidden="true">
                  {["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((day) => <span key={day}><i />{day}</span>)}
                </span>
              )}
              <p className={styles.emptyTitle}>
                {checking ? "Đang kiểm tra dữ liệu hoạt động"
                  : dataError ? "Chưa tải được dữ liệu tiến độ"
                  : unavailable ? "Chưa thể tải hoạt động"
                    : guest ? "Hoạt động học sẽ hiển thị ở đây"
                      : "Chưa có dữ liệu hoạt động"}
              </p>
              <p className={styles.muted}>
                {guest ? "Đăng nhập để xem tiến độ khi tính năng lưu học tập sẵn sàng."
                  : unavailable ? "Dữ liệu học tập hiện chưa hiển thị."
                    : checking ? "Dữ liệu sẽ hiển thị sau khi kiểm tra xong."
                      : "Tuần học của bạn sẽ hiện ở đây khi có dữ liệu được lưu."}
              </p>
            </div>
          )}
        </section>
      </div>

      <div className={styles.middleGrid}>
        <section className={styles.panel} aria-labelledby="recommendations-heading">
          <div className={styles.panelHeading}>
            <Sparkles className={styles.sectionIcon} size={24} aria-hidden="true" />
            <div>
              <h2 id="recommendations-heading">Bắt đầu từ đây</h2>
              <p className={styles.headingDescription}>Chọn một hướng để khám phá</p>
            </div>
          </div>
          <div className={styles.recommendationList}>
            <Recommendation title="Khám phá lộ trình học" description="Xem nơi bạn có thể bắt đầu học tiếng Nhật." href="/learn" />
            <Recommendation title="Duyệt thư viện kỹ năng" description="Tìm hiểu Kana, từ vựng và ngữ pháp." href="/skills" />
          </div>
          {guest && <p className={styles.panelFootnote}><Link href="/login">Đăng nhập</Link> để xem gợi ý cá nhân khi tiến độ học tập được hỗ trợ.</p>}
        </section>

        <section className={`${styles.panel} ${styles.goalPanel}`} aria-labelledby="goal-heading">
          <div className={styles.panelHeading}>
            <Goal className={styles.sectionIcon} size={24} aria-hidden="true" />
            <h2 id="goal-heading">Mục tiêu học tập</h2>
          </div>
          <div className={styles.goalEmpty}>
            <span className={styles.goalPlaceholder} aria-hidden="true"><Goal size={21} strokeWidth={1.6} /></span>
            <div>
              <p className={styles.emptyTitle}>
                {checking ? "Đang kiểm tra mục tiêu"
                  : unavailable ? "Chưa thể xem mục tiêu"
                    : "Chưa có mục tiêu học tập"}
              </p>
              <p className={styles.muted}>Mục tiêu học tập sẽ xuất hiện khi tính năng này sẵn sàng.</p>
              <Link className={styles.textLink} href="/learn">Xem lộ trình <ArrowRight size={15} aria-hidden="true" /></Link>
            </div>
          </div>
        </section>
      </div>

      <section className={styles.quickSection} aria-labelledby="quick-heading">
        <div className={styles.quickHeading}>
          <Grid2X2 className={styles.sectionIcon} size={23} aria-hidden="true" />
          <h2 id="quick-heading">Học nhanh</h2>
          <span>Khám phá theo cách của bạn</span>
        </div>
        <div className={styles.quickGrid}>
          {quickLinks.map((item) => {
            const Icon = item.icon;
            return (
              <Link className={styles.quickCard} href={item.href} key={item.title}
                aria-label={`${item.title} — ${item.href === "/learn" ? "mở Lộ trình học" : "mở Kỹ năng"}`}>
                <span className={styles.quickEyebrow}>{item.eyebrow}</span>
                <Icon className={styles.quickIcon} size={29} strokeWidth={1.5} aria-hidden="true" />
                <strong>{item.title}</strong>
                <span className={styles.quickSubtitle}>{item.subtitle}</span>
                <ArrowUpRight className={styles.quickArrow} size={18} aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function Recommendation({ title, description, href, minutes }: {
  title: string; description: string; href: string; minutes?: number;
}) {
  return (
    <Link className={styles.recommendation} href={href}>
      <span className={styles.recommendationSymbol}><BookOpen size={19} aria-hidden="true" /></span>
      <span className={styles.recommendationCopy}><strong>{title}</strong><small>{description}</small></span>
      {minutes !== undefined && <span className={styles.timeChip}>{minutes} phút</span>}
      <ArrowUpRight size={18} aria-hidden="true" />
    </Link>
  );
}
