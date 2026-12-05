import { AuthLayout } from "@/components/auth/auth-layout";
import { VerifyEmailView } from "@/components/auth/verify-email-view";

export default function VerifyEmailPage() {
  return (
    <AuthLayout>
      <VerifyEmailView />
    </AuthLayout>
  );
}
