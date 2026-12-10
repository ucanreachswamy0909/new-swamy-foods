/* SWAMY FOODS — Background Web Push Service Worker (Business Partner New Order Alerts)
 * Displays safe, PII-free new-order notifications and opens the authenticated Partner Dashboard.
 */

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let payload = {
    title: "SWAMY FOODS — New Order Received",
    body: "You have a new paid order awaiting your acceptance in the Partner Dashboard.",
    url: "/partner#partner-orders",
    tag: "swamy-foods-new-order",
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === "object") {
        payload = {
          title:
            typeof parsed.title === "string" && parsed.title.trim()
              ? parsed.title.trim().slice(0, 120)
              : payload.title,
          body:
            typeof parsed.body === "string" && parsed.body.trim()
              ? parsed.body.trim().slice(0, 240)
              : payload.body,
          url:
            typeof parsed.url === "string" && parsed.url.startsWith("/")
              ? parsed.url
              : payload.url,
          tag:
            typeof parsed.tag === "string" && parsed.tag.trim()
              ? parsed.tag.trim().slice(0, 80)
              : payload.tag,
        };
      }
    } catch {
      // Fall back to safe default notification without exposing raw data
    }
  }

  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      renotify: true,
      requireInteraction: true,
      data: { url: payload.url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl =
    event.notification &&
    event.notification.data &&
    typeof event.notification.data.url === "string"
      ? event.notification.data.url
      : "/partner#partner-orders";

  // Strictly enforce same-origin relative navigation path
  const safePath = rawUrl.startsWith("/") && !rawUrl.startsWith("//")
    ? rawUrl
    : "/partner#partner-orders";

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client && client.url.includes("/partner")) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(safePath);
      }
      return undefined;
    })
  );
});
