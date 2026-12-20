const DB_URL = "https://live-eta-test-default-rtdb.europe-west1.firebasedatabase.app"; // <-- metti il tuo URL senza / finale
const myId = crypto.randomUUID().slice(0, 6);

const params = new URLSearchParams(location.search);
const room = params.get("room") || crypto.randomUUID().slice(0, 8);
if (!params.get("room")) {
  history.replaceState(null, "", `?room=${room}`);
}

const etaEl = document.getElementById("eta");
const metaEl = document.getElementById("meta");
const shareBtn = document.getElementById("shareBtn");

shareBtn.onclick = async () => {
  const url = location.href;

  // 1. Prova API moderna
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(url);
      shareBtn.textContent = "Link copiato!";
      setTimeout(() => (shareBtn.textContent = "Copia link stanza"), 2000);
      return;
    }
  } catch {}

  // 2. Fallback classico (funziona su molti browser Android)
  try {
    const input = document.createElement("input");
    input.value = url;
    input.setAttribute("readonly", "");
    input.style.position = "fixed";
    input.style.opacity = "0";
    document.body.appendChild(input);
    input.focus();
    input.select();
    input.setSelectionRange(0, url.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(input);

    if (ok) {
      shareBtn.textContent = "Link copiato!";
      setTimeout(() => (shareBtn.textContent = "Copia link stanza"), 2000);
      return;
    }
  } catch {}

  // 3. Ultimo salvagente: menu Condividi del telefono o prompt manuale
  if (navigator.share) {
    try {
      await navigator.share({ title: "Live ETA", url });
      return;
    } catch {}
  }

  window.prompt("Copia questo link:", url);
};

// 1. Countdown locale al secondo
setInterval(() => {
  if (typeof remainingSec === "number" && remainingSec > 0) {
    remainingSec -= 1;
    const min = Math.floor(remainingSec / 60);
    const sec = remainingSec % 60;
    etaEl.textContent = `ETA: ${String(min).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }
}, 1000);

// 2. Calcolo percorso OSRM (massimo 1 volta ogni 25 secondi)
async function updateRouteIfNeeded() {
  if (!myPos || !peerPos) return;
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

// 3. Invio della mia posizione (massimo 1 volta ogni 5 secondi)
async function pushMyPos() {
  if (!myPos || DB_URL.includes("TUO-PROGETTO")) return;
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
  if (DB_URL.includes("TUO-PROGETTO")) {
    metaEl.textContent = "Incolla il tuo URL Firebase in app.js";
    return;
  }

  try {
    const res = await fetch(`${DB_URL}/rooms/${room}/users.json`);
    if (!res.ok) return;
    const users = await res.json();
    if (!users) return;

    const now = Date.now();
    const otherKey = Object.keys(users).find((k) => k !== myId);
    if (!otherKey) {
      metaEl.textContent = `In attesa dell'amico · Stanza ${room}`;
      return;
    }

    const u = users[otherKey];
    if (typeof u?.lat === "number" && typeof u?.lng === "number") {
      const ageSec = Math.round((now - (u.ts || now)) / 1000);
      peerPos = { lat: u.lat, lng: u.lng };
      peerMarker.setLatLng([peerPos.lat, peerPos.lng]);
      metaEl.textContent = `Amico visto ${ageSec}s fa · Stanza ${room}`;
      updateRouteIfNeeded();
    }
  } catch {}
}

setInterval(pullPeerPos, 5000);

// 5. GPS del telefono
if ("geolocation" in navigator) {
  navigator.geolocation.watchPosition(
    (pos) => {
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
}
