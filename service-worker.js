const CACHE_NAME = 'ultimate-flashcards-v4';
const ASR_CACHE = 'german-flashcards-asr-v1';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './js/today.js',
  './js/feedback-parser.js',
  './js/speech.js',
  './js/speech-worker.js',
  './lessons/starter.json',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

const FONT_HOSTS = ['fonts.googleapis.com', 'fonts.gstatic.com'];
const CDN_HOSTS = ['cdn.jsdelivr.net'];
const YOUTUBE_HOSTS = [
  'youtube.com',
  'www.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'i.ytimg.com',
  'ytimg.com',
  'googlevideo.com',
  'www.googlevideo.com'
];

function hostMatches(hostname, list) {
  return list.some((host) => hostname === host || hostname.endsWith('.' + host));
}

function isYouTubeRequest(url) {
  return hostMatches(url.hostname, YOUTUBE_HOSTS);
}

function isAppShellRequest(request, url) {
  if (url.origin !== self.location.origin) return false;
  if (request.mode === 'navigate') return true;
  return (
    url.pathname.endsWith('.html') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.json') ||
    url.pathname.endsWith('.wasm') ||
    url.pathname.endsWith('/')
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(APP_SHELL.map((url) =>
        fetch(url, { cache: 'no-cache' }).then((response) => {
          if (!response.ok) throw new Error('Could not cache ' + url);
          return cache.put(url, response);
        })
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((name) => name !== CACHE_NAME && name !== ASR_CACHE)
          .map((name) => caches.delete(name))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache YouTube players, thumbnails, or media.
  if (isYouTubeRequest(url)) return;

  if (url.href.includes('api.mymemory.translated.net')) return;

  if (url.origin !== self.location.origin) {
    if (!hostMatches(url.hostname, FONT_HOSTS) && !hostMatches(url.hostname, CDN_HOSTS)) {
      return;
    }
  }

  if (isAppShellRequest(request, url)) {
    event.respondWith(networkFirst(request));
    return;
  }

  event.respondWith(cacheFirst(request));
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const networkResponse = await fetch(request, { cache: 'no-cache' });
    if (networkResponse && networkResponse.ok) {
      cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    if (request.mode === 'navigate' || (request.headers.get('accept') || '').includes('text/html')) {
      const fallback = await cache.match('./index.html');
      if (fallback) return fallback;
    }
    throw err;
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  const networkResponse = await fetch(request);
  if (networkResponse && networkResponse.ok) {
    const cache = await caches.open(CACHE_NAME);
    cache.put(request, networkResponse.clone());
  }
  return networkResponse;
}

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
