import { usePermissions, useTenantSession } from "@/lib/auth/useSession";
import { getSessionTenantId } from "@/lib/auth/session";
import { TutorialGuide } from "@/features/tutorials/GuidePage";
import { TutorialProvider } from "@/features/tutorials/Tutorials";

/** Help & Guides (Phase B): the old English-only Store Guide content is
 * replaced by the bilingual tutorial catalogue on the same /app/guide
 * route and nav entry. Inside TenantShell the shell provider is reused;
 * standalone, this wrapper provides one (welcome never auto-opens here). */
export default function StoreGuidePage() {
  const { can, canTenant } = usePermissions();
  const { user } = useTenantSession();
  return (
    <TutorialProvider
      portal="tenant"
      identityKey={`${user?.id ?? "user"}:${getSessionTenantId() ?? ""}`}
      can={can}
      canTenant={canTenant}
      welcomeEnabled={false}
    >
      <TutorialGuide />
    </TutorialProvider>
  );
}
