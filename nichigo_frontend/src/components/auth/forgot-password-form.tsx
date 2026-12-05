"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { authApi } from "@/api/auth";
import { forgotPasswordOutcome, validateForgotEmail } from "@/lib/auth/account-email";
import { BrandLogo } from "@/components/branding/brand-logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import styles from "./auth-form.module.css";
import accountStyles from "./account-email.module.css";

export function ForgotPasswordForm() {
  const [email, setEmail] = React.useState("");
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});
  const [submitting, setSubmitting] = React.useState(false);
  const [result, setResult] = React.useState<{ ok: boolean; message: string } | null>(null);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setResult(null);
    const errors = validateForgotEmail(email);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setSubmitting(true);
    try {
      await authApi.requestPasswordReset(email.trim());
      setResult(forgotPasswordOutcome(null));
    } catch (cause) {
      setResult(forgotPasswordOutcome(cause));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className={styles.panel} aria-labelledby="forgot-title">
      <BrandLogo />
      <div className={styles.intro}>
        <h1 id="forgot-title">Quên mật khẩu</h1>
        <p className={styles.description}>Nhập email đăng ký, chúng tôi sẽ gửi hướng dẫn đặt lại mật khẩu.</p>
      </div>

      <div aria-live="polite">
        {result && (
          result.ok
            ? <p className={accountStyles.result} role="status">{result.message}</p>
            : <p className={styles.errorSummary} role="alert">{result.message}</p>
        )}
      </div>

      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <Input label="Email" type="email" name="email" autoComplete="email" inputMode="email" maxLength={320} required
          value={email} onChange={(event) => setEmail(event.target.value)} errorMessage={fieldErrors.email} />
        <Button type="submit" className={styles.submit} isLoading={submitting}>Gửi hướng dẫn</Button>
      </form>

      <Link href="/login" className={styles.homeLink}><ArrowLeft size={17} strokeWidth={1.8} aria-hidden="true" /> Quay lại đăng nhập</Link>
    </section>
  );
}
