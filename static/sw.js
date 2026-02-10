const CACHE_NAME = 'wealth-cache-v1';
const DATA_CACHE_NAME = 'wealth-data-cache-v1';

const FILES_TO_CACHE = [
    '/',
    '/static/style.css',
    '/static/script.js',
    'https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&display=swap',
    'https://cdn.jsdelivr.net/npm/chart.js',
    'https://cdn.jsdelivr.net/npm/luxon@3.4.4/build/global/luxon.min.js',
    'https://cdn.jsdelivr.net/npm/chartjs-adapter-luxon@1.3.1/dist/chartjs-adapter-luxon.umd.min.js'
];

self.addEventListener('install', (evt) => {
    evt.waitUntil(
        caches.open(CACHE_NAME).then((cache) => {
            console.log('Pre-caching offline page');
            return cache.addAll(FILES_TO_CACHE);
        })
    );
    self.skipWaiting();
});

self.addEventListener('activate', (evt) => {
    evt.waitUntil(
        caches.keys().then((keyList) => {
            return Promise.all(keyList.map((key) => {
                if (key !== CACHE_NAME && key !== DATA_CACHE_NAME) {
                    console.log('Removing old cache', key);
                    return caches.delete(key);
                }
            }));
        })
    );
    self.clients.claim();
});

self.addEventListener('fetch', (evt) => {
    // Only handle GET requests for caching
    if (evt.request.method !== 'GET') return;

    // API Data Caching (Network First, fallback to Cache)
    if (evt.request.url.includes('/api/')) {
        evt.respondWith(
            caches.open(DATA_CACHE_NAME).then((cache) => {
                return fetch(evt.request)
                    .then((response) => {
                        // If good response, cache it
                        if (response.status === 200) {
                            cache.put(evt.request.url, response.clone());
                        }
                        return response;
                    })
                    .catch(() => {
                        // Network failed, try cache
                        return cache.match(evt.request.url);
                    });
            })
        );
        return;
    }

    // Static Assets (Cache First, fallback to Network)
    evt.respondWith(
        caches.open(CACHE_NAME).then((cache) => {
            return cache.match(evt.request)
                .then((response) => {
                    return response || fetch(evt.request).then((fetchRes) => {
                        return caches.open(CACHE_NAME).then((cache) => {
                            cache.put(evt.request.url, fetchRes.clone());
                            return fetchRes;
                        });
                    });
                });
        })
    );
});
