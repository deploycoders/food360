/* Food360 Client Service Worker — Order Status Web Push Notifications */

function parsePushPayload(event) {
  const fallback = {
    title: "Actualización de tu pedido",
    body: "El estado de tu pedido en Food360 ha cambiado.",
    url: "/order",
    tag: "food360-client-order",
    eventType: null,
    orderId: null,
    orderCode: null,
  };

  if (!event || !event.data) return fallback;

  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === "object") {
      return {
        title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title : fallback.title,
        body: typeof parsed.body === "string" && parsed.body.trim() ? parsed.body : fallback.body,
        url: typeof parsed.url === "string" && parsed.url.startsWith("/") ? parsed.url : fallback.url,
        tag: typeof parsed.tag === "string" && parsed.tag.trim() ? parsed.tag : fallback.tag,
        eventType: typeof parsed.eventType === "string" ? parsed.eventType : null,
        orderId: typeof parsed.orderId === "string" ? parsed.orderId : null,
        orderCode: typeof parsed.orderCode === "string" ? parsed.orderCode : null,
      };
    }
  } catch {
    const text = typeof event.data.text === "function" ? event.data.text() : "";
    if (text) {
      return { ...fallback, body: text };
    }
  }

  return fallback;
}

async function handlePushEvent(event) {
  const data = parsePushPayload(event);
  const windowClients = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true,
  });

  const visibleClients = windowClients.filter(
    (client) => client.visibilityState === "visible" || client.focused === true,
  );

  // Si existe al menos una pestaña visible del cliente, no mostrar notificación del SO:
  // notificar a la vista activa vía postMessage para que sincronice el estado en pantalla.
  if (visibleClients.length > 0) {
    for (const client of visibleClients) {
      if (typeof client.postMessage === "function") {
        client.postMessage({
          type: "FOOD360_ORDER_PUSH_RECEIVED",
          payload: {
            eventType: data.eventType,
            orderId: data.orderId,
            orderCode: data.orderCode,
            url: data.url,
            tag: data.tag,
          },
        });
      }
    }
    return;
  }

  await self.registration.showNotification(data.title, {
    body: data.body,
    tag: data.tag,
    renotify: false,
    data: {
      url: data.url,
      orderId: data.orderId,
      eventType: data.eventType,
    },
  });
}

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  event.waitUntil(handlePushEvent(event));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const rawUrl = event.notification.data && event.notification.data.url;
  const targetUrl =
    typeof rawUrl === "string" && rawUrl.startsWith("/") ? rawUrl : "/order";

  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then(async (clientList) => {
        for (const client of clientList) {
          if ("focus" in client) {
            if ("navigate" in client && typeof client.navigate === "function") {
              await client.navigate(targetUrl).catch(() => undefined);
            }
            return client.focus();
          }
        }
        if (self.clients.openWindow) {
          return self.clients.openWindow(targetUrl);
        }
        return undefined;
      }),
  );
});
