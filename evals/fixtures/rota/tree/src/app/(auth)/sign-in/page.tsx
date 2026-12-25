import { redirect } from "next/navigation";

import { SignInForm } from "@/components/auth/AuthForms";
import { getSession } from "@/lib/auth";

export default async function SignInPage() {
  if (await getSession()) redirect("/venues");
  return (
    <main className="mx-auto mt-24 w-80 rounded-lg border border-slate-200 bg-white p-6">
      <h1 className="mb-4">Sign in to Rota</h1>
      <SignInForm />
      <p className="mt-4 text-xs text-slate-500">New here? Ask your manager to send you an invitation.</p>
    </main>
  );
}
