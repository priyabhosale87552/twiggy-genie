import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { TOKEN_COOKIE } from "@/lib/auth-route";
import { GenieChat } from "@/components/genie-chat";

export default async function ChatPage() {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) {
    redirect("/login");
  }
  return <GenieChat />;
}
