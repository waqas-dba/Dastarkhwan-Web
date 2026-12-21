import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router-dom";
// Q-15b (L10-06): latin subsets only — the app is English-only
// (D-151), so cyrillic/greek/vietnamese faces never ship in CSS.
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/inter/latin-800.css";
import "./index.css";
import { AppProviders } from "./app/providers";
import { router } from "./app/router";
import { ErrorBoundary } from "./app/ErrorBoundary";
import { installGlobalErrorHandlers } from "./lib/errorReporting";
import { loadRuntimeConfig } from "./lib/runtimeConfig";

// OPS-03: capture async errors React cannot see, from first paint.
installGlobalErrorHandlers();

// Public runtime config (platform hosts, map providers) from the
// backend, started at boot but never blocking first paint: consumers
// fall back to build-time values until/unless it lands.
void loadRuntimeConfig();

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element missing");

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    {/* Root boundary (OPS-03): last resort if providers/shell/router
        crash — plain words + reload, never a white screen. */}
    <ErrorBoundary>
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>
    </ErrorBoundary>
  </React.StrictMode>,
);
