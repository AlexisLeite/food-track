self.addEventListener('push', event => {
  event.waitUntil(self.registration.showNotification('CalorIA', {
    body: 'Hoy todavía no registraste comidas. Tocá para abrir tu diario.',
    icon: '/icons/comida-192.png',
    tag: 'comida-diario'
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const diary = windows.find(client => new URL(client.url).pathname === '/');
    if (!diary) return self.clients.openWindow('/#/day');
    await diary.focus();
    return diary.navigate('/#/day');
  })());
});
