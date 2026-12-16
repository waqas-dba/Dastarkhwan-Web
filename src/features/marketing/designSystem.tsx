import { Button } from "@/components/ui/button";

/** DEV-only design-system showcase, in its own module so the production
 *  marketing bundle never carries it: the router lazy-imports this file
 *  only when import.meta.env.DEV, and production serves NotFound. */
/** Design-system showcase (planning package Phase 1): every shared component
 *  on one page so visual regressions are obvious. Not linked from nav. */
export function DesignSystemPage() {
  return (
    <div className="space-y-8">
      <h1 className="text-3xl font-bold text-brand-deep">Design system</h1>
      <section>
        <h2 className="mb-3 font-semibold">Buttons (min 44px touch target)</h2>
        <div className="flex flex-wrap gap-2">
          <Button>Primary</Button>
          <Button variant="deep">Deep</Button>
          <Button variant="accent">Accent (dark on saffron)</Button>
          <Button variant="outline">Outline</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="destructive">Delete</Button>
          <Button size="lg">Large primary</Button>
        </div>
      </section>
      <section>
        <h2 className="mb-3 font-semibold">Colours</h2>
        <div className="flex flex-wrap gap-2 text-sm">
          <span className="rounded-control bg-brand px-3 py-2 text-on-brand">Brand #145A46</span>
          <span className="rounded-control bg-brand-deep px-3 py-2 text-on-brand-deep">Deep #0F4435</span>
          <span className="rounded-control bg-accent px-3 py-2 text-accent-foreground">Saffron #D99A2B</span>
          <span className="rounded-control bg-brand-soft px-3 py-2">Brand soft</span>
          <span className="rounded-control bg-warm px-3 py-2">Warm background</span>
        </div>
        <p className="mt-2 text-sm text-muted">
          Saffron is never small text on white (2.44:1 fails AA) — decoration, large shapes, or dark text on saffron only.
          Input borders use the strong border token (≥3:1), not the hairline divider colour.
        </p>
      </section>
      <section>
        <h2 className="mb-3 font-semibold">Type</h2>
        <p className="text-2xl font-semibold">Heading — Inter</p>
        <p>Body text is 16px minimum so it stays readable on small phones.</p>
      </section>
    </div>
  );
}

