const DB_URL = "https://live-eta-test-default-rtdb.europe-west1.firebasedatabase.app";
const myId = (crypto.randomUUID?.() || Math.random().toString(36).slice(2, 8)).slice(0, 6);

const params = new URLSearchParams(location.search);
const room = params.get("room") || crypto.randomUUID().slice(0, 8);
if (!params.get("room")) {
  history.replaceState(null, "", `?room=${room}`);
}

const etaEl = document.getElementById("eta");
const metaEl = document.getElementById("meta");
const shareBtn = document.getElementById("shareBtn");
const mapsBtn = document.getElementById("mapsBtn");
const stopBtn = document.getElementById("stopBtn");

shareBtn.textContent = "Invia stanza su WhatsApp";
shareBtn.onclick = () => {
  const url = location.href;
  const msg = encodeURIComponent(`Entra nella mia stanza posizione live: ${url}`);
  metaEl.textContent = `Link: ${url}`;
  window.location.href = `https://wa.me/?text=${msg}`;
};

const map = L.map("map").setView([41.117, 16.871], 13);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: "© OpenStreetMap"
}).addTo(map);

const myMarker = L.circleMarker([0, 0], { radius: 8 }).addTo(map);
const peerMarker = L.circleMarker([0, 0], { radius: 8, color: "#e11d48" }).addTo(map);
let routeLine = null;
let fittedOnce = false;

let myPos = null;
let peerPos = null;
let remainingSec = null;
let lastOsrmCall = 0;
let lastDbPush = 0;

let watchId = null;
let isSharing = true;

function syncMapsButton() {
  const hasTarget = Boolean(peerPos && typeof peerPos.lat === "number" && typeof peerPos.lng === "number");
  mapsBtn.disabled = !hasTarget;
}

mapsBtn.onclick = () => {
  if (!peerPos) return;
  const dest = `${peerPos.lat},${peerPos.lng}`;
  const originParam = myPos ? `&origin=${encodeURIComponent(`${myPos.lat},${myPos.lng}`)}` : "";
  const url = `https://www.google.com/maps/dir/?api=1${originParam}&destination=${encodeURIComponent(dest)}&travelmode=driving`;
  window.open(url, "_blank", "noopener,noreferrer");
};

// 1. Countdown locale al secondo
const countdownTimer = setInterval(() => {
  if (!isSharing) return;
  if (typeof remainingSec === "number" && remainingSec > 0) {
    remainingSec -= 1;
    const min = Math.floor(remainingSec / 60);
    const sec = remainingSec % 60;
    etaEl.textContent = `ETA: ${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
}, 1000);

// 2. Calcolo percorso OSRM (massimo 1 volta ogni 25 secondi)
async function updateRouteIfNeeded() {
  if (!isSharing || !myPos || !peerPos) return;
  const now = Date.now();
  if (now - lastOsrmCall < 25000) return;
  lastOsrmCall = now;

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
    metaEl.textContent = `Distanza: ${km} km · Stanza ${room}`;

    const coords = route.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
    if (routeLine) map.removeLayer(routeLine);
    routeLine = L.polyline(coords, { weight: 5 }).addTo(map);

    if (!fittedOnce) {
      map.fitBounds(routeLine.getBounds(), { padding: [40, 40] });
      fittedOnce = true;
    }
  } catch {
    // Se OSRM non risponde, il countdown locale continua a scendere
  }
}

// 3. Invio della mia posizione su Firebase (massimo 1 volta ogni 5 secondi)
async function pushMyPos() {
  if (!isSharing || !myPos || DB_URL.includes("TUO-PROGETTO")) return;
  const now = Date.now();
  if (now - lastDbPush < 5000) return;
  lastDbPush = now;

  try {
    await fetch(`${DB_URL}/rooms/${room}/users/${myId}.json`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat: myPos.lat, lng: myPos.lng, ts: now })
    });
  } catch {}
}

// 4. Lettura posizione dell'altro telefono (ogni 5 secondi)
async function pullPeerPos() {
  if (!isSharing) return;
  if (DB_URL.includes("TUO-PROGETTO")) {
    metaEl.textContent = "Incolla il tuo URL Firebase in app.js";
    return;
  }

  try {
    const res = await fetch(`${DB_URL}/rooms/${room}/users.json`);
    if (!res.ok) return;
    const users = await res.json();
    if (!users) return;

    const keys = Object.keys(users);
    const now = Date.now();
    const otherKey = keys.find((k) => k !== myId);

    if (!otherKey) {
      peerPos = null;
      syncMapsButton();
      metaEl.textContent = `In attesa dell'amico (${keys.length}/2) · Stanza ${room}`;
      return;
    }

    const u = users[otherKey];
    if (typeof u?.lat === "number" && typeof u?.lng === "number") {
      const ageSec = Math.round((now - (u.ts || now)) / 1000);
      peerPos = { lat: u.lat, lng: u.lng };
      peerMarker.setLatLng([peerPos.lat, peerPos.lng]);
      syncMapsButton();
      metaEl.textContent = `Amico visto ${ageSec}s fa · Stanza ${room}`;
      updateRouteIfNeeded();
    }
  } catch {}
}

const pollTimer = setInterval(pullPeerPos, 5000);

// 5. Cancellazione posizione su Firebase
async function deleteMyPos() {
  if (DB_URL.includes("TUO-PROGETTO")) return;
  try {
    await fetch(`${DB_URL}/rooms/${room}/users/${myId}.json`, {
      method: "DELETE"
    });
  } catch {}
}

async function stopSharing() {
  isSharing = false;
  stopBtn.disabled = true;
  stopBtn.textContent = "Condivisione fermata";
  mapsBtn.disabled = true;

  if (watchId !== null && "geolocation" in navigator) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }

  clearInterval(pollTimer);
  clearInterval(countdownTimer);

  remainingSec = null;
  myPos = null;
  peerPos = null;
  fittedOnce = false;

  if (routeLine) {
    map.removeLayer(routeLine);
    routeLine = null;
  }

  await deleteMyPos();

  etaEl.textContent = "ETA: --:--";
  metaEl.textContent = `Condivisione fermata · Stanza ${room}`;
}

stopBtn.onclick = stopSharing;

// Se chiudi o lasci la pagina, prova a ripulire il tuo nodo su Firebase
window.addEventListener("pagehide", () => {
  if (!isSharing || DB_URL.includes("TUO-PROGETTO")) return;
  navigator.sendBeacon?.(`${DB_URL}/rooms/${room}/users/${myId}.json`);
});

// 6. GPS del telefono
if ("geolocation" in navigator) {
  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      if (!isSharing) return;
      myPos = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      myMarker.setLatLng([myPos.lat, myPos.lng]);
      if (!peerPos) map.setView([myPos.lat, myPos.lng], 15);
      pushMyPos();
    },
    (err) => {
      metaEl.textContent = `Errore GPS: ${err.message}`;
    },
    { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
  );
} else {
  metaEl.textContent = "GPS non supportato su questo browser";
}
