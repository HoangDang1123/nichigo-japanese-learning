"use client";

import * as React from "react";
import Link from "next/link";
import { Check, Eye, EyeOff } from "lucide-react";
import { authApi } from "@/api/auth";
import { accountEmailErrorMessage, classifyAccountEmailError, takeTokenFromLocation, validateNewPassword } from "@/lib/auth/account-email";
import { BrandLogo } from "@/components/branding/brand-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LoadingState } from "@/components/states/loading-state";
import styles from "./auth-form.module.css";
import accountStyles from "./account-email.module.css";

type Phase = "reading" | "form" | "success" | "invalid";

export function ResetPasswordForm() {
  const tokenRef = React.useRef<string | null>(null); // in memory only; never logged or stored
  const [phase, setPhase] = React.useState<Phase>("reading");
  const [password, setPassword] = React.useState("");
  const [confirmation, setConfirmation] = React.useState("");
  const [showPassword, setShowPassword] = React.useState(false);
  const [showConfirmation, setShowConfirmation] = React.useState(false);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [error, setError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    tokenRef.current = takeTokenFromLocation(window.location, window.history);
    requestAnimationFrame(() => setPhase(tokenRef.current ? "form" : "invalid"));
  }, []);

  if (phase === "reading") {
    return <div className={styles.loading}><BrandLogo /><LoadingState label="Đang kiểm tra liên kết…" /></div>;
  }

  if (phase === "invalid") {
    return (
      <section className={styles.success} aria-labelledby="reset-invalid-title">
        <BrandLogo />
        <h2 id="reset-invalid-title">Liên kết không hợp lệ</h2>
        <p role="alert">Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn.</p>
        <Link href="/forgot-password" className={styles.homeLink}>Yêu cầu liên kết mới</Link>
      </section>
    );
  }

  if (phase === "success") {
    return (
      <section className={styles.success} aria-labelledby="reset-success-title" role="status">
        <BrandLogo />
        <span className={styles.successMark} aria-hidden="true"><Check size={22} strokeWidth={2} /></span>
        <h2 id="reset-success-title">Đã đặt lại mật khẩu</h2>
        <p>Mật khẩu mới đã được lưu. Hãy đăng nhập lại bằng mật khẩu mới.</p>
        <Link href="/login" className={styles.homeLink}>Đến trang đăng nhập</Link>
      </section>
    );
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    const errors = validateNewPassword(password, confirmation);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0 || !tokenRef.current) return;
    setSubmitting(true);
    try {
      await authApi.confirmPasswordReset(tokenRef.current, password);
      tokenRef.current = null;
      setPassword(""); setConfirmation("");
      setPhase("success");
    } catch (cause) {
      if (classifyAccountEmailError(cause) === "invalid_token") {
        tokenRef.current = null;
        setPhase("invalid");
      } else {
        setError(accountEmailErrorMessage(cause, "reset"));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const toggle = (shown: boolean, set: React.Dispatch<React.SetStateAction<boolean>>) => (
    <button type="button" className={styles.visibility} aria-label={shown ? "Ẩn mật khẩu" : "Hiện mật khẩu"} onClick={() => set((visible) => !visible)}>
      {shown ? <EyeOff size={19} strokeWidth={1.8} aria-hidden="true" /> : <Eye size={19} strokeWidth={1.8} aria-hidden="true" />}
    </button>
  );

  return (
    <section className={styles.panel} aria-labelledby="reset-title">
      <BrandLogo />
      <div className={styles.intro}>
        <h1 id="reset-title">Đặt lại mật khẩu</h1>
        <p className={styles.description}>Nhập mật khẩu mới cho tài khoản của bạn.</p>
      </div>
      <div aria-live="assertive">{error && <p className={styles.errorSummary} role="alert">{error}</p>}</div>
      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <div className={styles.passwordField}>
          <Input label="Mật khẩu mới" type={showPassword ? "text" : "password"} name="new-password" autoComplete="new-password"
            minLength={8} maxLength={72} required value={password} onChange={(event) => setPassword(event.target.value)} errorMessage={fieldErrors.password} />
          {toggle(showPassword, setShowPassword)}
        </div>
        <div className={styles.passwordField}>
          <Input label="Xác nhận mật khẩu mới" type={showConfirmation ? "text" : "password"} name="confirm-new-password" autoComplete="new-password"
            minLength={8} maxLength={72} required value={confirmation} onChange={(event) => setConfirmation(event.target.value)} errorMessage={fieldErrors.confirmation} />
          {toggle(showConfirmation, setShowConfirmation)}
        </div>
        <p className={styles.helper}>Mật khẩu cần từ 8 đến 72 byte.</p>
        <Button type="submit" className={styles.submit} isLoading={submitting}>Đặt lại mật khẩu</Button>
      </form>
      <p className={accountStyles.muted}>Sau khi đổi, các phiên đăng nhập hiện tại sẽ bị đăng xuất.</p>
    </section>
  );
}
