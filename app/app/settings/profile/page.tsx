import { ProfileSettingsClient } from "@/components/ProfileSettingsClient";
import { requireAppContext } from "@/lib/server-context";

export default async function ProfileSettingsPage() {
  const { user } = await requireAppContext();

  return (
    <ProfileSettingsClient
      initialName={user.name}
      email={user.email}
      emailVerifiedAt={user.emailVerifiedAt ? user.emailVerifiedAt.toISOString() : null}
    />
  );
}
