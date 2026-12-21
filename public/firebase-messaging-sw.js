/* Dastarkhwan phone alerts — Firebase messaging service worker.
 *
 * Config pattern (no secrets in the repo): the Firebase WEB config is
 * public client config, not a secret. The app receives it from
 * POST /notifications/push/status and registers this worker with the
 * config in the registration query string, e.g.
 *   /firebase-messaging-sw.js?apiKey=...&projectId=...&appId=...
 * The worker reads its own script URL on every start, so background
 * messages still initialise after the browser kills and restarts the
 * worker (in-memory postMessage config would be lost). A config change
 * registers a new worker URL, which the browser treats as an update.
 * The device identifier (FCM token) never appears in any URL.
 *
 * Compat scripts are pinned to the same Firebase version as the
 * bundled JS SDK (package.json "firebase": "13.5.1"). Keep them in step.
 */
importScripts(
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js",
  "https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js",
);

(function () {
  var params = new URL(self.location.href).searchParams;
  var config = {
    apiKey: params.get("apiKey") || "",
    authDomain: params.get("authDomain") || "",
    projectId: params.get("projectId") || "",
    messagingSenderId: params.get("messagingSenderId") || "",
    appId: params.get("appId") || "",
  };

  // Deep-link allowlist — mirror of allowedPushPath in
  // src/lib/push/pushClient.ts. A push payload may only open a known
  // in-app screen, never an arbitrary URL.
  var ALLOWED = [
    /^\/app$/,
    /^\/app\/orders$/,
    /^\/app\/orders\/[A-Za-z0-9_-]+$/,
    /^\/app\/kitchen$/,
    /^\/app\/subscription$/,
    /^\/app\/settings$/,
    /^\/platform$/,
    /^\/platform\/[a-z-]+$/,
  ];

  function allowedPath(raw) {
    if (typeof raw !== "string" || raw.charAt(0) !== "/" || raw.indexOf("//") === 0) {
      return null;
    }
    var path = raw.split(/[?#]/)[0];
    for (var i = 0; i < ALLOWED.length; i++) {
      if (ALLOWED[i].test(path)) return path;
    }
    return null;
  }

  if (config.apiKey && config.projectId && config.appId) {
    firebase.initializeApp(config);
    var messaging = firebase.messaging();
    messaging.onBackgroundMessage(function (payload) {
      var data = payload.data || {};
      var title =
        (payload.notification && payload.notification.title) || data.title || "Dastarkhwan alert";
      var body = (payload.notification && payload.notification.body) || data.body || "";
      var path =
        allowedPath(data.deepLink || data.path || data.url) ||
        (data.orderId ? "/app/orders/" + data.orderId : "/app");
      self.registration.showNotification(title, {
        body: body,
        icon: "/favicon.svg",
        badge: "/favicon.svg",
        tag: data.dedupeKey || data.eventId || undefined,
        data: { path: path },
      });
    });
  }

  self.addEventListener("notificationclick", function (event) {
    event.notification.close();
    var path = allowedPath(event.notification.data && event.notification.data.path) || "/app";
    // Reuse only a workspace tab of the same plane (/app for business
    // alerts, /platform for platform alerts). A customer storefront
    // tab (or any other page) is never hijacked/navigated away — a
    // new window opens instead. Exactly one of navigate+focus or
    // openWindow runs, so a click never double-opens.
    var planePrefix = path.indexOf("/platform") === 0 ? "/platform" : "/app";
    event.waitUntil(
      clients
        .matchAll({ type: "window", includeUncontrolled: true })
        .then(function (windowClients) {
          var target = null;
          for (var i = 0; i < windowClients.length; i++) {
            var client = windowClients[i];
            var pathname;
            try {
              pathname = new URL(client.url).pathname;
            } catch {
              continue;
            }
            if (pathname === path) {
              target = client;
              break;
            }
            if (
              !target &&
              (pathname === planePrefix || pathname.indexOf(planePrefix + "/") === 0)
            ) {
              target = client;
            }
          }
          if (target && "focus" in target) {
            var focused = function () {
              return target.focus();
            };
            if ("navigate" in target) {
              return target.navigate(path).then(focused, focused);
            }
            return focused();
          }
          return clients.openWindow(path);
        }),
    );
  });
})();
