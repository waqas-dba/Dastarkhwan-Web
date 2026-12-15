import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import "@fontsource/inter/800.css";
import "./index.css";
import { AppProviders } from "./app/providers";
import { router } from "./app/router";

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("Root element missing");

ReactDOM.createRoot(rootEl).render(
  <React.StrictMode>
    <AppProviders>
      {/* v7_startTransition: opt into the React Router v7 behaviour now
          (silences the future-flag console warning). */}
      <RouterProvider router={router} future={{ v7_startTransition: true }} />
    </AppProviders>
  </React.StrictMode>,
);
