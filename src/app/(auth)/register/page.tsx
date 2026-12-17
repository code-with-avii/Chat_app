import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { RegisterForm } from "@/features/auth/components/RegisterForm";

export const metadata: Metadata = {
  title: "Create an Account | Chat App",
  description: "Create a new account on Chat App",
};

export default async function RegisterPage() {
  const session = await getSession();
  if (session?.user) {
    redirect("/chat");
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1 text-center">
        <h2 className="text-xl font-semibold tracking-tight text-foreground">
          Create an account
        </h2>
        <p className="text-xs text-muted-foreground">
          Sign up to connect and chat with anyone in real-time
        </p>
      </div>
      <RegisterForm />
    </div>
  );
}
