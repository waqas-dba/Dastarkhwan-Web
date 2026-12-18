import { TutorialGuide } from "@/features/tutorials/GuidePage";
import { TutorialProvider } from "@/features/tutorials/Tutorials";
import { usePlatformAccess } from "./platformAccess";

/** Platform Help & Guides (/platform/guide): platform lessons only,
 * permission-filtered, same viewer/language/progress as tenant side.
 * Inside PlatformShell the shell provider is reused. */
export default function PlatformGuidePage() {
  const access = usePlatformAccess();
  return (
    <TutorialProvider
      portal="platform"
      identityKey="member"
      can={access.can}
      canTenant={access.can}
      welcomeEnabled={false}
    >
      <TutorialGuide />
    </TutorialProvider>
  );
}
