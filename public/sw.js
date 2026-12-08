// The app no longer works offline. Browsers that visited before still run the old
// service worker; this replaces it, drops its cache and removes itself. It can be
// deleted once everyone has opened the app again.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("totus-")).map((k) => caches.delete(k))))
      .then(() => self.registration.unregister()),
  );
});
