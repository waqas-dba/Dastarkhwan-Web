/* Appearance before first paint (no flash): resolve Light/Dark/Auto
       * from the saved per-device preference, set the .dark class, and
       * apply the custom app-colour variables the theme provider cached
       * (src/lib/theme/theme.tsx — keep keys in sync). First visit: CSS
       * defaults in index.css already match the derived default palette. */
      (function () {
        try {
          var mode = localStorage.getItem("dk.theme.mode");
          var dark =
            mode === "dark" ||
            (mode !== "light" &&
              window.matchMedia("(prefers-color-scheme: dark)").matches);
          var root = document.documentElement;
          if (dark) root.classList.add("dark");
          root.style.colorScheme = dark ? "dark" : "light";
          var cached = JSON.parse(localStorage.getItem("dk.theme.vars.v1") || "null");
          var vars = cached && cached[dark ? "dark" : "light"];
          if (vars) {
            for (var name in vars) {
              /* Only ever apply plain "R G B" triplets to brand variables. */
              if (/^--color-[a-z-]+$/.test(name) && /^\d{1,3} \d{1,3} \d{1,3}$/.test(vars[name])) {
                root.style.setProperty(name, vars[name]);
              }
            }
          }
        } catch (e) {
          /* Storage blocked: fall back to light CSS defaults. */
        }
      })();
