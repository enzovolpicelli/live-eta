const params = new URLSearchParams(location.search);
const room = params.get("room") || crypto.randomUUID().slice(0, 8);
if (!params.get("room")) {
  history.replaceState(null, "", `?room=${room}`);
}

document.getElementById("shareBtn").onclick = () => {
  navigator.clipboard?.writeText(location.href);
};

const map = L.map("map").setView([41.117, 16.871], 13);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "© OpenStreetMap"
}).addTo(map);

const myMarker = L.circleMarker([0, 0], { radius: 8 }).addTo(map);
const peerMarker = L.circleMarker([0, 0], { radius: 8, color: "#e11d48" }).addTo(map);
let routeLine = null;

let myPos = null;
let peerPos = null;
let remainingSec = null;
let lastOsrmCall = 0;

// 1. Countdown locale ogni secondo (zero chiamate di rete)
setInterval(() => {
  if (typeof remainingSec === "number" && remainingSec > 0) {
    remainingSec -= 1;
    const min = Math.floor(remainingSec / 60);
    const sec = remainingSec % 60;
    document.getElementById("eta").textContent =
      `ETA: ${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
}, 1000);

// 2. Calcolo percorso OSRM throttled (almeno ogni 25s)
async function updateRouteIfNeeded() {
  if (!myPos || !peerPos) return;
  const now = Date.now();
  if (now - lastOsrmCall < 25000) return;
  lastOsrmCall = now;

  // OSRM richiede lon,lat (non lat,lon)
  const url =
    `https://router.project-osrm.org/route/v1/driving/` +
    `${myPos.lng},${myPos.lat};${peerPos.lng},${peerPos.lat}` +
    `?overview=full&geometries=geojson`;

  try {
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    const route = data.routes?.[0];
    if (!route) return;

    remainingSec = Math.round(route.duration);
    const km = (route.distance / 1000).toFixed(1);
    document.getElementById("meta").textContent = `Distanza: ${km} km · Stanza ${room}`;

    const coords = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    if (routeLine) map.removeLayer(routeLine);
    routeLine = L.polyline(coords, { weight: 5 }).addTo(map);
  } catch {
    // In caso di timeout, il countdown locale continua a scendere
  }
}

// 3. GPS del telefono
if ("geolocation" in navigator) {
  navigator.geolocation.watchPosition(
    (pos) => {
      myPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      myMarker.setLatLng([myPos.lat, myPos.lng]);
      map.panTo([myPos.lat, myPos.lng], { animate: false });

      // TODO: qui invia myPos al canale realtime della stanza (es. Supabase / Firebase)
      // e quando arriva peerPos aggiorna peerMarker + chiama updateRouteIfNeeded()
      updateRouteIfNeeded();
    },
    (err) => {
      document.getElementById("meta").textContent = `Errore GPS: ${err.message}`;
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
  );
}
