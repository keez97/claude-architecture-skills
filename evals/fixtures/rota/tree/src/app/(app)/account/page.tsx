import { notFound } from "next/navigation";

import { PasswordForm, ProfileForm, SignOutDeviceButton } from "@/components/account/AccountForms";
import { Section } from "@/components/ui/Field";
import { requireSession } from "@/lib/auth";
import { getUser, listDevices } from "@/server/auth/service";

export default async function AccountPage() {
  const session = await requireSession();
  const [user, devices] = await Promise.all([getUser(session.userId), listDevices(session.userId)]);
  if (!user) notFound();

  return (
    <>
      <h1>Your account</h1>
      <Section title="Profile">
        <ProfileForm name={user.name} phone={user.phone} />
      </Section>
      <Section title="Password">
        <PasswordForm />
      </Section>
      <Section title="Phones signed in to the app">
        {devices.length === 0 ? <p className="text-sm text-slate-500">None.</p> : null}
        <ul className="divide-y divide-slate-200 text-sm">
          {devices.map((device) => (
            <li key={device.id} className="flex items-center justify-between py-1.5">
              <span>
                {device.deviceName ?? "Unnamed phone"}
                <span className="ml-2 text-slate-500">
                  {device.lastUsedAt ? `last used ${device.lastUsedAt.toISOString().slice(0, 10)}` : "not used yet"}
                </span>
              </span>
              <SignOutDeviceButton tokenId={device.id} />
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}
