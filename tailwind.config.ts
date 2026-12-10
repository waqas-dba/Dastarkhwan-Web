import type { Config } from "tailwindcss";

/** Design tokens from the planning package §13. Saffron is NEVER small text on white
 *  (2.44:1 fails AA) — decoration / large / dark-text-on-saffron only.
 *  Input borders use --border-strong #6B7280-class measured ≥3:1 on white (Phase-1 fix). */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: { DEFAULT: "#145A46", deep: "#0F3D32", soft: "#E8F3EE" },
        accent: { DEFAULT: "#D99A2B", foreground: "#1F2933" },
        warm: "#F7F6F2",
        surface: "#FFFFFF",
        ink: "#1F2933",
        muted: "#5B6B84",
        line: "#E4E7EC",
        strong: "#6B7280",
        success: "#0E6E4C",
        warning: "#A15C00",
        danger: "#B42318",
        info: "#175CD3",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", '"Segoe UI"', "Roboto", "sans-serif"],
        urdu: ['"Noto Nastaliq Urdu"', '"Noto Sans Arabic"', "serif"],
        "urdu-ui": ['"Noto Sans Arabic"', "Inter", "sans-serif"],
      },
      minHeight: { touch: "44px", touchlg: "48px" },
      minWidth: { touch: "44px" },
    },
  },
  plugins: [],
} satisfies Config;
