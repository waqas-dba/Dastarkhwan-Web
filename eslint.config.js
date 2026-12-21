import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import jsxA11y from "eslint-plugin-jsx-a11y";

export default tseslint.config(
  { ignores: ["dist", "node_modules", "playwright-report", "test-results", "public/theme-init.js", "public/boot-watchdog.js", "scripts/*.mjs"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Phone-alerts service worker: service-worker globals + the
    // compat SDK's global `firebase` (importScripts). Lint it rather
    // than ignore it — it is shipped code.
    files: ["public/firebase-messaging-sw.js"],
    languageOptions: {
      globals: {
        self: "readonly",
        clients: "readonly",
        importScripts: "readonly",
        firebase: "readonly",
        URL: "readonly",
      },
    },
  },
  {
    plugins: { "react-hooks": reactHooks, "jsx-a11y": jsxA11y },
    rules: {
      ...reactHooks.configs.recommended.rules,
      ...jsxA11y.configs.recommended.rules,
      // G-03: recommended jsx-a11y is on. Two scoped adjustments:
      // - labels wrap our Input/Select/Textarea primitives (they forward
      //   to real form controls), so name them as controls;
      // - no-autofocus: every current use is an inline add/edit form the
      //   user just opened with an explicit tap, where moving focus to
      //   the first field is the accessible behaviour (low-literacy
      //   mobile flow). DOM-element autofocus stays an error.
      "jsx-a11y/label-has-associated-control": [
        "error",
        { controlComponents: ["Input", "Select", "Textarea"], assert: "either" },
      ],
      "jsx-a11y/no-autofocus": ["error", { ignoreNonDOM: true }],
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: "dangerouslySetInnerHTML is forbidden (store content renders as text).",
        },
      ],
    },
  },
);
