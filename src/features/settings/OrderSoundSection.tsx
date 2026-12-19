import { Bell, BellOff, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/shared";
import { playOrderSound, useOrderSound } from "@/lib/orderAlerts";

/**
 * New-order sound setting (B8/UX-019). Shown only to people whose job
 * includes seeing orders — the same people the shell runs order alerts
 * for (PERM.ordersView in TenantShell); SettingsPage applies that gate.
 *
 * The choice is kept on this phone/computer only (localStorage via
 * useOrderSound) and applies at once, without waiting for an order
 * toast. Copy states the real limit plainly: alerts check about every
 * 5 seconds only while this tab is open and showing — a hidden tab,
 * another app, or a locked phone stays silent until Dastarkhwan is
 * opened again. No push/background promise is made.
 */
export function OrderSoundSection() {
  const { soundMode, setSound } = useOrderSound();
  const on = soundMode === "on";
  return (
    <SectionCard ariaLabel="New order sound" className="mb-6">
      <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
        {on ? (
          <Bell className="h-5 w-5 text-brand" aria-hidden />
        ) : (
          <BellOff className="h-5 w-5 text-brand" aria-hidden />
        )}
        New order sound
      </h2>
      <p className="mb-3 text-sm text-muted">
        Play a sound on this phone or computer when a new order comes in. This choice stays on
        this device only — every phone or computer used for orders needs its own choice.
      </p>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="New order sound on or off">
        <Button
          variant={on ? "primary" : "outline"}
          aria-pressed={on}
          className="min-h-touch lg:min-h-control"
          onClick={() => setSound("on")}
        >
          <Bell className="h-5 w-5" aria-hidden /> Sound on
        </Button>
        <Button
          variant={on ? "outline" : "primary"}
          aria-pressed={!on}
          className="min-h-touch lg:min-h-control"
          onClick={() => setSound("muted")}
        >
          <BellOff className="h-5 w-5" aria-hidden /> Sound off
        </Button>
        <Button variant="outline" className="min-h-touch lg:min-h-control" onClick={() => playOrderSound()}>
          <Volume2 className="h-5 w-5" aria-hidden /> Test sound
        </Button>
      </div>
      <p className="mt-3 text-sm text-muted" role="note">
        Sound works only while Dastarkhwan is open and showing on this device. If the tab is
        hidden, you are in another app, or the phone is locked, there is no sound — new orders
        appear when you open Dastarkhwan again. Keep the orders screen open during busy hours.
      </p>
    </SectionCard>
  );
}
