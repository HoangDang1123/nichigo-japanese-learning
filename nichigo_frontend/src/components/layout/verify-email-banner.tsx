"use client";

import * as React from "react";
import { authApi } from "@/api/auth";
import { accountEmailErrorMessage, shouldShowVerifyBanner, VERIFY_BANNER_DISMISS_KEY, VERIFY_BANNER_TEXT } from "@/lib/auth/account-email";
import { useAppSelector } from "@/store/hooks";
import styles from "./verify-email-banner.module.css";

export interface VerifyEmailBannerViewProps {
  sending: boolean;
  message: string;
  failed: boolean;
  onResend: () => void;
  onDismiss: () => void;
}

export function VerifyEmailBannerView({ sending, message, failed, onResend, onDismiss }: VerifyEmailBannerViewProps) {
  return (
    <section className={styles.banner} aria-label="Nhắc xác minh email">
      <p className={styles.text}>{VERIFY_BANNER_TEXT}</p>
      <div className={styles.actions}>
        <button type="button" className={styles.action} onClick={onResend} disabled={sending}>
          {sending ? "Đang gửi…" : "Gửi lại email"}
        </button>
        <button type="button" className={styles.dismiss} onClick={onDismiss} aria-label="Ẩn nhắc nhở xác minh email">Để sau</button>
      </div>
      <p className={styles.message} role={failed ? "alert" : "status"} aria-live="polite">{message}</p>
    </section>
  );
}

/** Dismissible per browser session; shown only when `/me` says `emailVerified === false`. */
export function VerifyEmailBanner() {
  const user = useAppSelector((state) => state.auth.user);
  const [dismissed, setDismissed] = React.useState(true); // hidden until sessionStorage has been read
  const [sending, setSending] = React.useState(false);
  const [message, setMessage] = React.useState("");
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    let value = false;
    try { value = window.sessionStorage.getItem(VERIFY_BANNER_DISMISS_KEY) === "true"; } catch { /* storage unavailable */ }
    requestAnimationFrame(() => setDismissed(value));
  }, []);

  if (!shouldShowVerifyBanner(user, dismissed)) return null;

  const resend = async () => {
    setSending(true); setMessage(""); setFailed(false);
    try {
      await authApi.resendEmailVerification();
      setMessage("Đã gửi email xác minh. Hãy kiểm tra hộp thư của bạn.");
    } catch (cause) {
      setFailed(true);
      setMessage(accountEmailErrorMessage(cause, "resend"));
    } finally { setSending(false); }
  };
  const dismiss = () => {
    setDismissed(true);
    try { window.sessionStorage.setItem(VERIFY_BANNER_DISMISS_KEY, "true"); } catch { /* ignore */ }
  };
  return <VerifyEmailBannerView sending={sending} message={message} failed={failed} onResend={resend} onDismiss={dismiss} />;
}
