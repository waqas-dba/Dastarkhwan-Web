/* Apply the saved manual preference before first paint. Missing or invalid
   values always start in Light; system preferences are intentionally ignored. */
(function () {
  try {
    var dark = localStorage.getItem("dk.theme.mode") === "dark";
    var root = document.documentElement;
    /* Interface language before first paint (EN default, ur-PK/RTL
       only on the stored manual choice; provider keeps it in sync). */
    var urdu = localStorage.getItem("dk.language") === "ur";
    root.lang = urdu ? "ur-PK" : "en";
    root.dir = urdu ? "rtl" : "ltr";
    root.classList.toggle("dark", dark);
    root.style.colorScheme = dark ? "dark" : "light";
    var cached = JSON.parse(localStorage.getItem("dk.theme.vars.v1") || "null");
    var vars = cached && cached[dark ? "dark" : "light"];
    if (vars) {
      for (var name in vars) {
        if (/^--color-[a-z-]+$/.test(name) && /^\d{1,3} \d{1,3} \d{1,3}$/.test(vars[name])) {
          root.style.setProperty(name, vars[name]);
        }
      }
    }
  } catch (e) {
    /* Storage may be blocked; the stylesheet's Light palette is the fallback. */
  }
})();
