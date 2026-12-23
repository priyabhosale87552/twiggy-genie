import Link from "next/link";
import { AuthForm } from "../../components/auth-form";

export default function LoginPage() {
  return (
    <main className="auth-card">
      <p className="eyebrow">Twiggy Genie</p>
      <h1>Log in</h1>
      <p>Sign in to continue your food order.</p>
      <AuthForm mode="login" />
      <p className="auth-switch">New here? <Link href="/signup">Create an account</Link></p>
    </main>
  );
}
