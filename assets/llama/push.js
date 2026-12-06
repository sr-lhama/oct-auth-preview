(() => {
  "use strict";
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const route = value => value === "queue" || uuid.test(value || "") ? value : null;
  const pendingKey = "oct-pending-chat";

  function pendingChat() {
    const requested = route(new URL(location.href).searchParams.get("chat"));
    try {
      if (requested) sessionStorage.setItem(pendingKey, requested);
      return requested || route(sessionStorage.getItem(pendingKey));
    } catch { return requested; }
  }

  function start({ client, userId, openChat, localAudioReady }) {
    const section = document.getElementById("octPushSettings");
    const toggle = document.getElementById("octPushToggle");
    const test = document.getElementById("octPushTest");
    const status = document.getElementById("octPushStatus");
    const localPreference = "oct-chat-push:" + userId;
    let registration;
    let subscription;
    let enabled = false;
    let busy = false;
    let pendingTest;
    let registrationPromise;

    function open(id) {
      if (!route(id)) return;
      const url = new URL(location.href);
      url.searchParams.delete("chat");
      history.replaceState(history.state, "", url);
      try { sessionStorage.removeItem(pendingKey); } catch {}
      openChat(id);
    }
    open(pendingChat());

    if (!window.isSecureContext || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      section.hidden = false;
      toggle.hidden = true;
      status.textContent = "Este navegador não oferece notificações do chat. Use o Chrome atualizado.";
      return { stop: async () => {} };
    }

    function onWorkerMessage(event) {
      const worker = registration?.active;
      if (!worker || !event.source || event.source.scriptURL !== worker.scriptURL) return;
      if (event.data?.type === "oct-chat-push-test-result" && pendingTest?.id === event.data.eventId) {
        pendingTest.confirm(event.data.displayed === true);
      }
      if (event.data?.type === "oct-chat-push-active") event.ports[0]?.postMessage(localAudioReady());
      if (event.data?.type === "oct-chat-push-open" && route(event.data.conversationId)) {
        open(event.data.conversationId);
        event.ports[0]?.postMessage(true);
      }
    }
    navigator.serviceWorker.addEventListener("message", onWorkerMessage);

    function setMessage(message) { status.textContent = message; }
    function draw() {
      toggle.textContent = enabled ? "Desativar aviso do Windows" : "Ativar aviso do Windows";
      toggle.disabled = busy;
      toggle.setAttribute("aria-pressed", String(enabled));
      test.hidden = !enabled;
      test.disabled = busy;
    }
    function optedIn(value) {
      try {
        if (value === true) localStorage.setItem(localPreference, "1");
        if (value === false) localStorage.removeItem(localPreference);
        return localStorage.getItem(localPreference) === "1";
      } catch { return false; }
    }
    async function api(action, fields = {}) {
      const { data, error } = await client.functions.invoke("oct-chat-push", { body: { action, ...fields } });
      if (error) {
        const result = await error.context?.json?.().catch(() => null);
        const e = new Error(result?.error || "unavailable");
        throw e;
      }
      return data;
    }
    async function activate() {
      const active = await registrationPromise;
      const { publicKey } = await api("key");
      subscription = await active.pushManager.getSubscription();
      if (subscription && subscription.options.applicationServerKey) {
        const oldKey = new Uint8Array(subscription.options.applicationServerKey);
        const encoded = btoa(String.fromCharCode(...oldKey)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        if (encoded !== publicKey) {
          await subscription.unsubscribe();
          subscription = null;
        }
      }
      subscription ||= await active.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
      await api("subscribe", { subscription: subscription.toJSON() });
      enabled = true;
      optedIn(true);
      setMessage("Avisos ativos neste navegador, inclusive com a aba do painel fechada.");
    }

    async function deactivate() {
      const active = await registrationPromise;
      const current = await active.pushManager.getSubscription();
      if (current) {
        const result = await Promise.allSettled([api("unsubscribe", { endpoint: current.endpoint }), current.unsubscribe()]);
        const serverDisabled = result[0].status === "fulfilled";
        const browserDisabled = result[1].status === "fulfilled" && (result[1].value || !(await active.pushManager.getSubscription()));
        if (!serverDisabled && !browserDisabled) throw new Error("unavailable");
      }
      subscription = null;
      enabled = false;
      optedIn(false);
      setMessage("Avisos do Windows desativados neste navegador.");
    }

    function report(error) {
      if (Notification.permission === "denied") {
        setMessage("O Chrome bloqueou as notificações. Permita o aviso nas configurações deste site e tente novamente.");
      } else if (error?.message === "unsupported_endpoint") {
        setMessage("Use o Chrome para ativar os avisos neste computador.");
      } else if (error?.message === "rate_limited") {
        setMessage("Aguarde alguns segundos antes de enviar outro teste.");
      } else {
        setMessage("Não foi possível concluir agora. Tente novamente.");
      }
    }

    section.hidden = false;
    busy = true;
    draw();
    registrationPromise = navigator.serviceWorker.register("./oct-chat-push-sw.js?v=2")
      .then(() => navigator.serviceWorker.ready)
      .then(active => (registration = active));
    registrationPromise.then(async active => {
      subscription = await active.pushManager.getSubscription();
      if (Notification.permission === "granted" && optedIn()) {
        await activate();
      } else if (subscription && Notification.permission === "granted") {
        enabled = (await api("status", { endpoint: subscription.endpoint })).enabled;
        if (enabled) setMessage("Avisos ativos neste navegador, inclusive com a aba do painel fechada.");
      } else if (Notification.permission === "denied") {
        report();
      }
    }).catch(report).finally(() => { busy = false; draw(); });

    toggle.onclick = async () => {
      if (busy) return;
      busy = true;
      draw();
      try {
        if (enabled) {
          await deactivate();
        } else {
          const permission = await Notification.requestPermission();
          if (permission === "granted") await activate();
          else if (permission === "denied") report();
        }
      } catch (error) { report(error); }
      finally { busy = false; draw(); }
    };

    test.onclick = async () => {
      if (!enabled || !subscription || busy) return;
      busy = true;
      draw();
      let timer;
      const eventId = crypto.randomUUID();
      const receipt = new Promise(confirm => { pendingTest = { id: eventId, confirm }; });
      try {
        await api("test", { endpoint: subscription.endpoint, eventId });
        setMessage("Teste enviado. Aguardando confirmação do Chrome…");
        const displayed = await Promise.race([receipt, new Promise(resolve => { timer = setTimeout(() => resolve(null), 8000); })]);
        if (displayed === true) {
          setMessage("O Chrome recebeu o teste. Se o aviso não apareceu, confira os banners do Google Chrome nas notificações do Windows.");
        } else if (displayed === false) {
          setMessage("O Chrome recebeu o teste, mas não conseguiu exibir o aviso. Confira a permissão de notificações deste site.");
        } else {
          await registration.showNotification("Teste local do Sr. Lhama", {
            body: "Este aviso testa a exibição de notificações neste computador.",
            icon: "./admin-icon.svg",
            tag: "oct-chat-test",
            data: { conversationId: "queue" },
          });
          setMessage("O Chrome ainda não confirmou o Web Push. Procure o aviso “Teste local do Sr. Lhama” no Windows.");
        }
      } catch (error) {
        if (error?.message === "subscription_expired") {
          await subscription.unsubscribe().catch(() => {});
          subscription = null;
          enabled = false;
          optedIn(false);
          setMessage("A autorização anterior expirou. Ative o aviso do Windows novamente.");
        } else {
          report(error);
        }
      }
      finally { clearTimeout(timer); pendingTest = null; busy = false; draw(); }
    };

    return {
      async stop() {
        navigator.serviceWorker.removeEventListener("message", onWorkerMessage);
        optedIn(false);
        if (!registration) return;
        try { await deactivate(); } catch {}
      },
    };
  }

  window.OCTChatPush = { start, pendingChat };
})();
