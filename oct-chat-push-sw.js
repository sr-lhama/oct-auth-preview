"use strict";

const dashboard = new URL("dashboard.html", self.registration.scope);
const adminIcon = new URL("admin-icon.svg", self.registration.scope).href;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function dashboardWindows() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(windows =>
    windows.filter(client => {
      const url = new URL(client.url);
      return url.origin === dashboard.origin && (url.pathname === dashboard.pathname ||
        url.pathname === new URL(self.registration.scope).pathname);
    })
  );
}

function askDashboard(client, message) {
  const channel = new MessageChannel();
  return new Promise(resolve => {
    const finish = result => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(result);
    };
    const timer = setTimeout(() => finish(false), 400);
    channel.port1.onmessage = event => finish(event.data === true);
    try {
      client.postMessage(message, [channel.port2]);
    } catch {
      finish(false);
    }
  });
}

self.addEventListener("install", event => event.waitUntil(self.skipWaiting()));
self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("push", event => {
  event.waitUntil((async () => {
    let payload;
    try { payload = event.data?.json(); } catch { return; }
    const test = payload?.kind === "test";
    if (!test && (!["request", "message"].includes(payload?.kind) || !uuid.test(payload.conversationId))) return;
    if (!test) {
      const windows = await dashboardWindows();
      const active = await Promise.all(windows
        .filter(client => client.focused && client.visibilityState === "visible")
        .map(client => askDashboard(client, { type: "oct-chat-push-active" })));
      if (active.includes(true)) return; // The active panel uses the existing ICQ alert.
    }
    const tag = test ? "oct-chat-test" : "oct-chat-" + payload.conversationId;
    const existing = await self.registration.getNotifications({ tag });
    if (!test && existing.some(item => item.data?.eventId === payload.eventId)) return;
    const title = test ? "Teste de alerta do Sr. Lhama"
      : payload.kind === "request" ? "Cliente pediu atendimento" : "Nova mensagem no chat";
    let displayed = false;
    try {
      await self.registration.showNotification(title, {
        body: test ? "Clique para abrir o atendimento." : "Orlando Custom Tees · Clique para abrir a conversa.",
        icon: adminIcon,
        tag,
        renotify: true,
        data: { conversationId: test ? "queue" : payload.conversationId, eventId: payload.eventId },
      });
      displayed = true;
    } finally {
      if (test && uuid.test(payload.eventId)) {
        for (const client of await dashboardWindows()) {
          client.postMessage({ type: "oct-chat-push-test-result", eventId: payload.eventId, displayed });
        }
      }
    }
  })());
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const conversationId = event.notification.data?.conversationId;
  if (conversationId !== "queue" && !uuid.test(conversationId)) return;
  event.waitUntil((async () => {
    const windows = await dashboardWindows();
    const existing = windows.find(client => client.focused) || windows[0];
    if (existing && await askDashboard(existing, { type: "oct-chat-push-open", conversationId })) {
      return existing.focus();
    }
    const target = new URL(dashboard);
    target.searchParams.set("chat", conversationId);
    return self.clients.openWindow(target.href);
  })());
});
