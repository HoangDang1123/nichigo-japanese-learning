"use client";

import * as React from "react";
import Link from "next/link";
import { Check } from "lucide-react";
import { authApi } from "@/api/auth";
import { accountEmailErrorMessage, classifyAccountEmailError, takeTokenFromLocation } from "@/lib/auth/account-email";
import { BrandLogo } from "@/components/branding/brand-logo";
import { Button } from "@/components/ui/button";
import { LoadingState } from "@/components/states/loading-state";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { checkSession } from "@/store/slices/auth-slice";
import styles from "./auth-form.module.css";
import accountStyles from "./account-email.module.css";

type Phase = "confirming" | "success" | "invalid" | "failed";

export function VerifyEmailView() {
  const dispatch = useAppDispatch();
  const authStatus = useAppSelector((state) => state.auth.status);
  const tokenRef = React.useRef<string | null>(null); // in memory only; never logged or stored
  const started = React.useRef(false);
  const [phase, setPhase] = React.useState<Phase>("confirming");
  const [failure, setFailure] = React.useState("");
  const [resending, setResending] = React.useState(false);
  const [resendMessage, setResendMessage] = React.useState<{ ok: boolean; text: string } | null>(null);

  const confirm = React.useCallback(async () => {
    const token = tokenRef.current;
    if (!token) { setPhase("invalid"); return; }
    setPhase("confirming");
    try {
      await authApi.confirmEmailVerification(token);
      tokenRef.current = null;
      setPhase("success");
      void dispatch(checkSession()); // refresh `/me` so the reminder banner disappears
    } catch (cause) {
      if (classifyAccountEmailError(cause) === "invalid_token") {
        tokenRef.current = null;
        setPhase("invalid");
      } else {
        setFailure(accountEmailErrorMessage(cause, "verify"));
        setPhase("failed");
      }
    }
  }, [dispatch]);

  React.useEffect(() => {
    if (started.current) return; // confirm exactly once, even under Strict Mode double effects
    started.current = true;
    tokenRef.current = takeTokenFromLocation(window.location, window.history);
    void confirm();
  }, [confirm]);

  const resend = async () => {
    setResending(true); setResendMessage(null);
    try {
      await authApi.resendEmailVerification();
      setResendMessage({ ok: true, text: "Đã gửi email xác minh. Hãy kiểm tra hộp thư của bạn." });
    } catch (cause) {
      setResendMessage({ ok: false, text: accountEmailErrorMessage(cause, "resend") });
    } finally { setResending(false); }
  };

  if (phase === "confirming") {
    return <div className={styles.loading}><BrandLogo /><LoadingState label="Đang xác minh email…" /></div>;
  }

  if (phase === "success") {
    return (
      <section className={styles.success} aria-labelledby="verify-title" role="status">
        <BrandLogo />
        <span className={styles.successMark} aria-hidden="true"><Check size={22} strokeWidth={2} /></span>
        <h2 id="verify-title">Đã xác minh email</h2>
        <p>Cảm ơn bạn. Email của tài khoản đã được xác minh.</p>
        <Link href="/" className={styles.homeLink}>Về trang chủ</Link>
      </section>
    );
  }

  const signedIn = authStatus === "authenticated";
  return (
    <section className={styles.success} aria-labelledby="verify-title">
      <BrandLogo />
      <h2 id="verify-title">{phase === "invalid" ? "Liên kết không dùng được" : "Chưa xác minh được"}</h2>
      <p role="alert">{phase === "invalid" ? "Liên kết xác minh không hợp lệ hoặc đã hết hạn." : failure}</p>
      <div className={accountStyles.actions}>
        {phase === "failed" && <Button onClick={() => void confirm()}>Thử lại</Button>}
        {phase === "invalid" && signedIn && <Button onClick={resend} isLoading={resending}>Gửi lại email xác minh</Button>}
        {phase === "invalid" && authStatus !== "authenticated" && authStatus !== "checking" && (
          <p className={accountStyles.muted}>Hãy <Link href="/login" className={styles.homeLink}>đăng nhập</Link> để gửi lại email xác minh.</p>
        )}
      </div>
      <div aria-live="polite">
        {resendMessage && <p className={resendMessage.ok ? accountStyles.result : styles.errorSummary} role={resendMessage.ok ? "status" : "alert"}>{resendMessage.text}</p>}
      </div>
    </section>
  );
}
