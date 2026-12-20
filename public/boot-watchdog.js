/* B-01 boot watchdog (no-fake-UI, owner ruling 2026-12-18): the
   static "Loading…" shell in index.html paints before JS so first
   paint never waits on the API — but if the entry script itself
   never arrives (server stopped mid-load, chunk refused, connection
   dropped), React never mounts and that placeholder would sit
   forever with no error and no retry (assessment B-01: indefinite
   "Loading… / Please wait a moment." ≥15s). This plain script is
   same-origin (CSP script-src 'self' blocks inline) and outside the
   entry bundle. React replaces #root's children on mount, removing
   #boot-placeholder; if it is still here after the same 12s bound
   the in-app SlowLoadingNote uses, the app did not start — say so
   in plain words, distinguishing a device that is offline from a
   server that is not answering, and offer a reload. Nothing is
   cancelled: if the script arrives late, React still mounts and
   replaces this state. */
(function () {
  var BOOT_TIMEOUT_MS = 12000;
  window.setTimeout(function () {
    var placeholder = document.getElementById("boot-placeholder");
    if (!placeholder) return; // React mounted; nothing to explain.
    var offline = navigator.onLine === false;
    placeholder.removeAttribute("aria-hidden");
    placeholder.setAttribute("role", "alert");
    var heading = placeholder.querySelector("[data-boot-heading]");
    var body = placeholder.querySelector("[data-boot-body]");
    if (heading) heading.textContent = "We could not load this page";
    if (body) {
      body.textContent = offline
        ? "No internet connection. Check your connection, then reload the page."
        : "The server is not answering right now. Please wait a moment, then reload the page.";
    }
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = "Reload the page";
    button.style.cssText =
      "margin-top:16px;min-height:44px;padding:0 20px;border:0;border-radius:6px;" +
      "background:#145A46;color:#FFFDF8;font-size:16px;font-weight:700;cursor:pointer";
    button.addEventListener("click", function () {
      window.location.reload();
    });
    var box = placeholder.querySelector("[data-boot-box]") || placeholder;
    box.appendChild(button);
  }, BOOT_TIMEOUT_MS);
})();
