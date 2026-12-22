import Link from "next/link";
import { AuthForm } from "@/components/auth-form";

export default function SignupPage() {
  return (
    <main className="auth-card">
      <p className="eyebrow">Twiggy Genie</p>
      <h1>Create your account</h1>
      <p>Your profile keeps restaurant and dish recommendations safe for you.</p>
      <AuthForm mode="signup" />
      <p className="auth-switch">Already registered? <Link href="/login">Log in</Link></p>
    </main>
  );
}
