// Service worker: permite instalar la app y abrirla sin conexión.
// Los archivos de la app se piden siempre a la red primero (así cada deploy se ve
// enseguida) y solo si no hay conexión se usa la copia guardada.
// Las consultas a Supabase no pasan por acá.
var CACHE = "libro-gastos-v1";
var SHELL = [
  "./",
  "index.html",
  "styles.css",
  "app.js",
  "config.js",
  "manifest.webmanifest",
  "icons/icon-192.png"
];

self.addEventListener("install", function(ev){
  ev.waitUntil(
    caches.open(CACHE).then(function(c){ return c.addAll(SHELL); }).catch(function(){})
  );
  self.skipWaiting();
});

self.addEventListener("activate", function(ev){
  ev.waitUntil(
    caches.keys().then(function(keys){
      // Solo las cachés propias: Planes (/planes/) tiene las suyas en el mismo sitio.
      return Promise.all(keys.filter(function(k){ return k.indexOf("libro-gastos-") === 0 && k !== CACHE; })
        .map(function(k){ return caches.delete(k); }));
    }).then(function(){ return self.clients.claim(); })
  );
});

function isStaticCdn(url){
  return url.hostname === "cdn.jsdelivr.net" ||
    url.hostname === "fonts.googleapis.com" ||
    url.hostname === "fonts.gstatic.com";
}

self.addEventListener("fetch", function(ev){
  var req = ev.request;
  if(req.method !== "GET") return;
  var url = new URL(req.url);

  if(url.origin === self.location.origin){
    ev.respondWith(
      fetch(req).then(function(res){
        if(res.ok){
          var copy = res.clone();
          caches.open(CACHE).then(function(c){ c.put(req, copy); });
        }
        return res;
      }).catch(function(){
        return caches.match(req).then(function(hit){
          return hit || (req.mode === "navigate" ? caches.match("index.html") : undefined);
        });
      })
    );
    return;
  }

  // Librería de Supabase (versión fija) y tipografías: primero la copia guardada.
  if(isStaticCdn(url)){
    ev.respondWith(
      caches.match(req).then(function(hit){
        return hit || fetch(req).then(function(res){
          if(res.ok || res.type === "opaque"){
            var copy = res.clone();
            caches.open(CACHE).then(function(c){ c.put(req, copy); });
          }
          return res;
        });
      })
    );
  }
});

// ---------- avisos (notificaciones push de lo que anota otra persona) ----------
self.addEventListener("push", function(ev){
  var d = {};
  try { d = ev.data ? ev.data.json() : {}; } catch(e){ d = {}; }
  ev.waitUntil(self.registration.showNotification(d.title || "Gastos", {
    body: d.body || "",
    tag: d.tag,
    icon: "icons/icon-192.png"
  }));
});

// Tocar la notificación abre la app (o trae al frente la que ya está abierta, sin confundirla con Planes, Cocina o Finanzas).
self.addEventListener("notificationclick", function(ev){
  ev.notification.close();
  var home = self.registration.scope;
  ev.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function(list){
    for(var i = 0; i < list.length; i++){
      var path = list[i].url.split(/[?#]/)[0];
      if((path === home || path === home + "index.html") && "focus" in list[i]) return list[i].focus();
    }
    return self.clients.openWindow(home);
  }));
});
