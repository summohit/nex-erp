/*
 * The background half of web push.
 *
 * A notification that arrives while the tab is closed — or backgrounded, or on
 * another tab — is delivered to this worker, not to the app. Without it "your
 * shift starts in 10 minutes" only ever reaches someone already looking at the
 * page, which is the one person who does not need it.
 *
 * CONFIG COMES FROM THE QUERY STRING
 *
 * A service worker cannot read Angular's environment. The usual workaround is
 * to paste the Firebase config in here too, which leaves two copies to drift
 * apart — and a mismatched sender id fails silently, with notifications simply
 * never arriving. Instead PushNotificationsService registers this file with the
 * config appended to the URL, so environment.ts stays the single source.
 *
 * compat builds are used deliberately: importScripts cannot load ES modules in
 * a classic worker, and this file has to remain plain JS served from the web
 * root, outside the Angular build.
 */
// A new version of this worker takes over at once instead of waiting for every MIRA tab to close
// (21 Dec 2026): otherwise a deploy leaves people on the old notification code for days.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.14.1/firebase-messaging-compat.js');

const params = new URLSearchParams(self.location.search);
const config = {
  apiKey: params.get('apiKey'),
  authDomain: params.get('authDomain'),
  projectId: params.get('projectId'),
  storageBucket: params.get('storageBucket'),
  messagingSenderId: params.get('messagingSenderId'),
  appId: params.get('appId'),
};

if (config.projectId && config.messagingSenderId) {
  firebase.initializeApp(config);
  const messaging = firebase.messaging();

  messaging.onBackgroundMessage((payload) => {
    if (payload.data?.type === 'TEAM_CHAT') return showChat(payload.data);
    const title = payload.notification?.title || 'MIRA';
    self.registration.showNotification(title, {
      body: payload.notification?.body || '',
      icon: '/icon.png',
      badge: '/icon.png',
      // Collapse repeats of the same thing. Three shift reminders in ten
      // minutes should replace each other in the tray, not stack up.
      tag: payload.data?.conversationId ? `chat-${payload.data.conversationId}` : (payload.data?.type || 'mira-erp'),
      renotify: true,
      data: { linkUrl: payload.data?.linkUrl || '/' },
    });
  });
}

/*
 * MIRA Chat (21 Dec 2026). The server sends chat pushes as data only so this worker draws them:
 * one notification per chat that counts new messages ("3 new messages", last lines shown),
 * the group or sender photo, and Reply / Mark as read buttons.
 */
const API = params.get('apiUrl') || '/api';
const shownIds = new Set();
self.addEventListener('message', (event) => {
  if (event.data?.type === 'mira-chat-push' && event.data.data) event.waitUntil(showChat(event.data.data));
});
async function showChat(d) {
  const conv = d.conversationId || '';
  // Several MIRA tabs can each pass on the same push; draw it once.
  const once = d.messageId ? `m${d.messageId}` : '';
  if (once) { if (shownIds.has(once)) return; shownIds.add(once); if (shownIds.size > 500) shownIds.clear(); }
  // Calls (21 Dec 2026): an incoming call stays on screen with Answer / Decline; a missed call is a plain notice.
  if (d.call === 'ring' || d.call === 'missed') {
    const key = `c${d.callId}-${d.call}`;
    if (shownIds.has(key)) return; shownIds.add(key);
    if (d.call === 'missed') {
      (await self.registration.getNotifications({ tag: `call-${d.callId}` })).forEach((n) => n.close());
      return self.registration.showNotification(d.title || 'MIRA Chat', {
        body: d.body || 'Missed call', icon: d.icon || '/images/mira-chat-icon-64.png', badge: '/icon.png',
        tag: `call-missed-${d.callId}`, data: { linkUrl: d.linkUrl || '/chat' },
      });
    }
    return self.registration.showNotification(d.title || 'Incoming call', {
      body: d.body || 'Incoming call', icon: d.icon || '/images/mira-chat-icon-64.png', badge: '/icon.png',
      tag: `call-${d.callId}`, requireInteraction: true, renotify: true, vibrate: [300, 200, 300, 200, 300],
      actions: [{ action: 'answer', title: 'Answer' }, { action: 'dismiss', title: 'Decline' }],
      data: { linkUrl: d.linkUrl || '/chat', call: true },
    });
  }
  if (d.kind === 'membership') {
    return self.registration.showNotification(d.title || 'MIRA Chat', {
      body: d.body || '', icon: d.icon || '/images/mira-chat-icon-64.png', badge: '/icon.png',
      tag: `chat-member-${conv}`, data: { linkUrl: d.linkUrl || '/chat' },
    });
  }
  const tag = `chat-${conv}`;
  const old = (await self.registration.getNotifications({ tag }))[0];
  const prev = old?.data || {};
  const count = (prev.count || 0) + 1;
  const lines = [...(prev.lines || []), d.body || ''].slice(-3);
  const title = count > 1 ? `${d.title} · ${count} new messages` : d.title;
  const body = count > 1 ? lines.join('\n') : (d.body || '');
  const actions = d.actionToken ? [
    { action: 'reply', type: 'text', title: 'Reply', placeholder: 'Type a reply' },
    { action: 'read', title: 'Mark as read' },
  ] : [];
  return self.registration.showNotification(title || 'MIRA Chat', {
    body, icon: d.icon || '/images/mira-chat-icon-64.png', badge: '/icon.png',
    tag, renotify: true, actions,
    data: { linkUrl: d.linkUrl || `/chat?c=${conv}`, token: d.actionToken || '', count, lines, title: d.title, icon: d.icon || '' },
  });
}

async function chatAction(path, body) {
  const res = await fetch(`${API}/team-chat-push/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(String(res.status));
}

/*
 * Focus the tab that is already open rather than launching a second one — the
 * app holds a websocket and in-memory state, and a duplicate tab throws both
 * away for no reason.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.linkUrl || '/';
  const n = event.notification;
  // Chat buttons: Mark as read, or Reply (typed in the notification where the system supports it;
  // elsewhere the Reply button just opens the chat).
  // Decline from the notification just closes it; the call stops ringing after 35 s and shows as missed.
  if (event.action === 'dismiss' && n.data?.call) return;
  if (event.action === 'read' && n.data?.token) {
    event.waitUntil(chatAction('read', { token: n.data.token }).catch(() => {}));
    return;
  }
  if (event.action === 'reply' && n.data?.token && event.reply) {
    event.waitUntil(chatAction('reply', { token: n.data.token, text: event.reply }).catch(() =>
      self.registration.showNotification('Reply not sent', { body: 'Open MIRA Chat to try again.', tag: n.tag, data: { linkUrl: target } })));
    return;
  }

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      // MIRA Chat links go to the MIRA Chat tab if one is open, otherwise its own new tab,
      // so the MIRA page you were on is left alone.
      if (target.startsWith('/chat')) {
        const chat = clients.find((c) => new URL(c.url).pathname.startsWith('/chat'));
        if (chat) { chat.navigate(target).catch(() => {}); return chat.focus(); }
        return self.clients.openWindow(target);
      }
      for (const client of clients) {
        if ('focus' in client) {
          client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      return self.clients.openWindow(target);
    }),
  );
});
