/* global self */
/* User-only generic notifications. Calendar content is fetched after authentication. */
self.addEventListener('push', (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const task = data?.kind === 'task';
  event.waitUntil(
    self.registration.showNotification(task ? 'Trinity task update' : 'Trinity reminder', {
      body: task ? 'Open Updates to review your task.' : 'Open your calendar to review a reminder.',
      tag: typeof data?.tag === 'string' ? data.tag.slice(0, 100) : 'calendar',
      data: { task },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.openWindow(event.notification.data?.task ? '/?updates=1' : '/?calendar=1'),
  );
});
