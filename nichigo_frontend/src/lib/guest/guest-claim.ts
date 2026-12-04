import type { ClaimedGuestData } from "../../api/auth";

/** Short Vietnamese confirmation of what moved from the Guest into the new account; null when nothing moved. */
export function guestClaimMessage(claimed: ClaimedGuestData | null | undefined): string | null {
  if (!claimed) return null;
  const parts: string[] = [];
  if (claimed.completedLessons > 0) parts.push(`${claimed.completedLessons} bài đã hoàn thành`);
  if (claimed.bookmarks > 0) parts.push(`${claimed.bookmarks} mục đã lưu`);
  if (claimed.attempts > 0) parts.push(`${claimed.attempts} bài kiểm tra`);
  if (parts.length === 0) return null;
  return `Đã chuyển tiến độ học của bạn vào tài khoản: ${parts.join(", ")}.`;
}
