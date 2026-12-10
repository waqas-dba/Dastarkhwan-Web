import { useState } from "react";
import { Link, NavLink, Navigate, Outlet, useNavigate } from "react-router-dom";
import {
  Activity,
  BookOpen,
  Building2,
  CreditCard,
  FileText,
  Gauge,
  Globe,
  KeyRound,
  LogOut,
  ScrollText,
  ShieldAlert,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { getPlatformToken, setPlatformToken } from "@/lib/auth/session";
import { cn } from "@/lib/utils";
import { platformLogout } from "./api";
import { ThemeToggle } from "@/lib/theme/ThemeToggle";

const NAV = [
  { to: "/platform", label: "Overview", icon: Gauge, end: true },
  { to: "/platform/tenants", label: "Tenants", icon: Building2 },
  { to: "/platform/domains", label: "Domains", icon: Globe },
  { to: "/platform/plans", label: "Plans", icon: BookOpen },
  { to: "/platform/features", label: "Features", icon: Sparkles },
  { to: "/platform/subscriptions", label: "Subscriptions", icon: FileText },
  { to: "/platform/payments", label: "Payment review", icon: CreditCard },
  { to: "/platform/dues", label: "Dues", icon: Wallet },
  { to: "/platform/instructions", label: "Payment instructions", icon: ScrollText },
  { to: "/platform/members", label: "Members & roles", icon: KeyRound },
  { to: "/platform/users", label: "Users", icon: Users },
  { to: "/platform/audit", label: "Audit", icon: ScrollText },
  { to: "/platform/operations", label: "Operations", icon: Activity },
  { to: "/platform/erasure", label: "Danger zone", icon: ShieldAlert },
] as const;

function navCls({ isActive }: { isActive: boolean }): string {
  return cn(
    "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium",
    isActive ? "bg-brand text-on-brand" : "text-ink hover:bg-brand-soft",
  );
}

function navClsDark({ isActive }: { isActive: boolean }): string {
  return cn(
    "flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium",
    isActive ? "bg-accent text-accent-foreground" : "text-white hover:bg-white/10",
  );
}

/** Platform staff shell. Guard: no in-memory platform token → login.
 *  Desktop: sidebar. Mobile: top bar + horizontally scrolling nav. */
export default function PlatformShell() {
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);

  if (!getPlatformToken()) {
    return <Navigate to="/platform/login" replace />;
  }

  async function signOut() {
    setSigningOut(true);
    try {
      await platformLogout();
    } catch {
      /* token is cleared locally regardless — the session must not survive */
    } finally {
      setPlatformToken(null);
      navigate("/platform/login", { replace: true });
    }
  }

  return (
    <div className="min-h-screen bg-page">
      <header className="bg-brand-fixed text-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3">
          <Link to="/platform" className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-accent" aria-hidden />
            <span className="text-base font-semibold">Dastarkhwan Platform — staff only</span>
          </Link>
          <div className="flex items-center gap-1">
            <ThemeToggle onDarkBar />
            <Button
              variant="ghost"
              size="sm"
              className="text-white hover:bg-white/10"
              onClick={signOut}
              disabled={signingOut}
            >
              <LogOut className="h-4 w-4" aria-hidden /> {signingOut ? "Signing out…" : "Sign out"}
            </Button>
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-4 pb-3 lg:hidden" aria-label="Platform">
          {NAV.map(({ to, label, icon: Icon, ...rest }) => (
            <NavLink key={to} to={to} className={navClsDark} {...("end" in rest ? { end: true } : {})}>
              <Icon className="h-4 w-4" aria-hidden /> {label}
            </NavLink>
          ))}
        </nav>
      </header>

      <div className="mx-auto flex max-w-7xl gap-6 px-4 py-5">
        <nav className="sticky top-5 hidden h-fit w-56 shrink-0 flex-col gap-1 lg:flex" aria-label="Platform">
          {NAV.map(({ to, label, icon: Icon, ...rest }) => (
            <NavLink key={to} to={to} className={navCls} {...("end" in rest ? { end: true } : {})}>
              <Icon className="h-4 w-4" aria-hidden /> {label}
            </NavLink>
          ))}
        </nav>
        <main className="min-w-0 flex-1">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
