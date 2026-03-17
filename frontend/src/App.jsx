import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Circle, CircleMarker, MapContainer, Marker, Popup, TileLayer } from "react-leaflet";
import L from "leaflet";

const DEFAULT_CENTER = [55.7558, 37.6173];
const MOBILE_PANELS = ["map", "people", "chat"];

const avatarSvg = (seed) => {
  const colors = ["#ffb703", "#fb8500", "#219ebc", "#023047", "#8ecae6", "#6d6875"];
  const color = colors[Math.abs(seed) % colors.length];
  return `
  <svg xmlns="http://www.w3.org/2000/svg" width="46" height="46" viewBox="0 0 46 46">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${color}" />
        <stop offset="1" stop-color="#fef6e4" />
      </linearGradient>
    </defs>
    <circle cx="23" cy="23" r="22" fill="url(#g)" stroke="#111" stroke-width="2"/>
    <circle cx="23" cy="19" r="7" fill="#111"/>
    <path d="M11 38c3-7 21-7 24 0" fill="#111"/>
  </svg>`;
};

const svgDataUrl = (seed) => `data:image/svg+xml;utf8,${encodeURIComponent(avatarSvg(seed))}`;

const createIcon = (label, seed) =>
  L.divIcon({
    className: "avatar-marker",
    html: `<div class="avatar-wrap">${avatarSvg(seed)}<span>${label || "User"}</span></div>`
  });

const createPhotoIcon = (label, url) =>
  L.divIcon({
    className: "avatar-marker",
    html: `<div class="avatar-wrap"><img src="${url}" alt="${label || "User"}"/><span>${label || "User"}</span></div>`
  });

const colorFromId = (id) => {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue} 70% 50%)`;
};

function useWebSocket(url, onMessage, onStatus) {
  const wsRef = useRef(null);

  useEffect(() => {
    let alive = true;
    let ws;

    if (!url) {
      return () => {
        alive = false;
        if (ws) ws.close();
      };
    }

    const connect = () => {
      ws = new WebSocket(url);
      wsRef.current = ws;
      ws.onmessage = (event) => {
        if (!alive) return;
        onMessage(event);
      };
      ws.onerror = () => {
        if (!alive) return;
        if (onStatus) onStatus("error");
      };
      ws.onclose = () => {
        if (!alive) return;
        if (onStatus) onStatus("closed");
        setTimeout(connect, 1000);
      };
      ws.onopen = () => {
        if (onStatus) onStatus("open");
        ws.send("ping");
      };
    };

    connect();
    return () => {
      alive = false;
      if (ws) ws.close();
    };
  }, [url, onMessage]);

  return wsRef;
}

export default function App() {
  const [userId, setUserId] = useState(() => `user-${Math.floor(Math.random() * 10000)}`);
  const [label, setLabel] = useState("Me");
  const [avatarUrl, setAvatarUrl] = useState("");
  const [locations, setLocations] = useState([]);
  const [status, setStatus] = useState("offline");
  const [error, setError] = useState("");
  const [accuracy, setAccuracy] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [lastPosition, setLastPosition] = useState(null);
  const [loadingLocations, setLoadingLocations] = useState(true);
  const [lastSync, setLastSync] = useState(null);
  const [mobilePanel, setMobilePanel] = useState(MOBILE_PANELS[0]);
  const [wsStatus, setWsStatus] = useState("idle");
  const [toasts, setToasts] = useState([]);
  const [notificationState, setNotificationState] = useState(
    typeof Notification !== "undefined" ? Notification.permission : "unsupported"
  );
  const [messageFeed, setMessageFeed] = useState([]);
  const [chatMode, setChatMode] = useState("global");
  const [activePeer, setActivePeer] = useState("");
  const [messageText, setMessageText] = useState("");
  const lastLocationIdsRef = useRef(new Set());
  const messageIdsRef = useRef(new Set());
  const mapRef = useRef(null);
  const [center, setCenter] = useState(DEFAULT_CENTER);

  const defaultBase =
    import.meta.env.VITE_API_BASE || `http://${window.location.hostname}:8000`;
  const [apiBase, setApiBase] = useState(
    () => localStorage.getItem("apiBase") || defaultBase
  );

  useEffect(() => {
    localStorage.setItem("apiBase", apiBase);
  }, [apiBase]);

  const addToast = useCallback((text, tone = "info") => {
    const id = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setToasts((prev) => [...prev, { id, text, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((toast) => toast.id !== id));
    }, 4200);
  }, []);

  const pushNotification = useCallback((title, body) => {
    if (typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    new Notification(title, { body });
  }, []);

  const requestNotifications = useCallback(async () => {
    if (typeof Notification === "undefined") return;
    const permission = await Notification.requestPermission();
    setNotificationState(permission);
    if (permission === "granted") {
      addToast("Notifications enabled", "success");
    }
  }, [addToast]);

  const mergeMessages = useCallback((incoming) => {
    if (!incoming) return;
    const list = Array.isArray(incoming) ? incoming : [incoming];
    setMessageFeed((prev) => {
      const next = [...prev];
      list.forEach((msg) => {
        if (!msg?.id || messageIdsRef.current.has(msg.id)) return;
        messageIdsRef.current.add(msg.id);
        next.push(msg);
      });
      return next.slice(-300);
    });
  }, []);

  const handleMessage = useCallback(
    (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === "locations") {
          setLocations(msg.data || []);
          setLoadingLocations(false);
          setLastSync(new Date());
        }
        if (msg.type === "message" && msg.data) {
          mergeMessages(msg.data);
          if (msg.data.sender_id !== userId) {
            const preview = msg.data.text?.slice(0, 80) || "New message";
            addToast(preview, "info");
            pushNotification("New message", preview);
          }
        }
      } catch {}
    },
    [addToast, mergeMessages, pushNotification, userId]
  );

  const wsUrl = useMemo(() => {
    try {
      const base = new URL(apiBase);
      const protocol = base.protocol === "https:" ? "wss:" : "ws:";
      return `${protocol}//${base.host}/ws`;
    } catch {
      return "";
    }
  }, [apiBase]);

  const fetchLocations = useCallback(async (silent = false) => {
    if (!silent) setLoadingLocations(true);
    try {
      const res = await fetch(`${apiBase}/api/locations`);
      if (!res.ok) throw new Error(`Backend error: ${res.status}`);
      const data = await res.json();
      setLocations(data || []);
      setLastSync(new Date());
      setLoadingLocations(false);
      setError((prev) => {
        if (!prev) return "";
        if (prev.startsWith("Backend error") || prev.startsWith("Cannot reach backend")) {
          return "";
        }
        return prev;
      });
    } catch (err) {
      setLoadingLocations(false);
      setError(err?.message || `Cannot reach backend at ${apiBase}`);
    }
  }, [apiBase]);

  const fetchMessages = useCallback(
    async (scope, peerId = "") => {
      try {
        const params = new URLSearchParams({ scope });
        if (scope === "direct") {
          if (!peerId) return;
          params.set("user_id", userId);
          params.set("peer_id", peerId);
        }
        const res = await fetch(`${apiBase}/api/messages?${params.toString()}`);
        if (!res.ok) return;
        const data = await res.json();
        mergeMessages(data || []);
      } catch {}
    },
    [apiBase, mergeMessages, userId]
  );

  const sendMessage = useCallback(
    async (event) => {
      event.preventDefault();
      const text = messageText.trim();
      if (!text) return;
      if (chatMode === "direct" && !activePeer) {
        addToast("Choose a person for direct chat", "warning");
        return;
      }
      setMessageText("");
      const payload = {
        sender_id: userId,
        sender_label: label,
        text,
        target_id: chatMode === "direct" ? activePeer : null
      };
      try {
        const res = await fetch(`${apiBase}/api/messages`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (!res.ok) {
          throw new Error(`Backend error: ${res.status}`);
        }
        const data = await res.json();
        mergeMessages(data);
      } catch (err) {
        addToast(err?.message || "Cannot send message", "warning");
      }
    },
    [activePeer, addToast, apiBase, chatMode, label, messageText, mergeMessages, userId]
  );

  const requestGeoipFallback = useCallback(async () => {
    try {
      const res = await fetch(`${apiBase}/api/geoip/me`);
      if (!res.ok) return;
      const data = await res.json();
      if (isNumber(data?.lat) && isNumber(data?.lon)) {
        setCenter([data.lat, data.lon]);
        setLastPosition([data.lat, data.lon]);
        setStatus("approx");
        setError("Using approximate location");
      }
    } catch {}
  }, [apiBase]);

  const wsRef = useWebSocket(wsUrl, handleMessage, setWsStatus);

  useEffect(() => {
    const timer = setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send("ping");
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [wsRef]);

  useEffect(() => {
    fetchLocations();
    fetchMessages("global");
  }, [fetchLocations, fetchMessages]);

  useEffect(() => {
    if (chatMode === "direct" && activePeer) {
      fetchMessages("direct", activePeer);
    }
  }, [activePeer, chatMode, fetchMessages]);

  useEffect(() => {
    const timer = setInterval(() => {
      fetchLocations(true);
    }, 20000);
    return () => clearInterval(timer);
  }, [fetchLocations]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        fetchLocations(true);
        fetchMessages("global");
        if (chatMode === "direct" && activePeer) {
          fetchMessages("direct", activePeer);
        }
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => document.removeEventListener("visibilitychange", handleVisibility);
  }, [activePeer, chatMode, fetchLocations, fetchMessages]);

  useEffect(() => {
    if (typeof Notification === "undefined") return;
    setNotificationState(Notification.permission);
  }, []);

  useEffect(() => {
    if (!navigator.geolocation) {
      setStatus("no-gps");
      setError("Geolocation is not supported on this device.");
      requestGeoipFallback();
      return;
    }

    let timeoutId = setTimeout(() => {
      setStatus("waiting");
      setError("Waiting for GPS signal...");
      requestGeoipFallback();
    }, 12000);

    const watchId = navigator.geolocation.watchPosition(
      async (pos) => {
        if (timeoutId) {
          clearTimeout(timeoutId);
          timeoutId = null;
        }
        const payload = {
          user_id: userId,
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          avatar_url: avatarUrl || null,
          label
        };
        setCenter([payload.lat, payload.lon]);
        setLastPosition([payload.lat, payload.lon]);
        setAccuracy(pos.coords.accuracy || null);
        setLastUpdated(new Date());
        setStatus("online");
        setError("");
        try {
          const res = await fetch(`${apiBase}/api/locations`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          });
          if (!res.ok) {
            setError(`Backend error: ${res.status}`);
          }
        } catch {
          setError(`Cannot reach backend at ${apiBase}`);
        }
      },
      (err) => {
        setStatus("denied");
        setError(err?.message || "Location permission denied.");
        requestGeoipFallback();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    );

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      navigator.geolocation.clearWatch(watchId);
    };
  }, [apiBase, avatarUrl, label, requestGeoipFallback, userId]);

  const isNumber = (value) => typeof value === "number" && Number.isFinite(value);
  const formatCoord = (value) => (isNumber(value) ? value.toFixed(5) : "--");
  const statusText = useMemo(() => {
    if (status === "online") return "Tracking live (high accuracy)";
    if (status === "approx") return "Approximate location";
    if (status === "denied") return "Location access denied";
    if (status === "no-gps") return "GPS not supported";
    if (status === "waiting") return "Waiting for GPS";
    return "Waiting for GPS";
  }, [status]);

  const me = locations.find((loc) => loc.user_id === userId);
  const displayLocations = useMemo(() => {
    const normalized = locations.filter(
      (loc) => isNumber(loc.lat) && isNumber(loc.lon)
    );
    if (!me && lastPosition) {
      normalized.push({
        user_id: userId,
        label,
        lat: lastPosition[0],
        lon: lastPosition[1],
        avatar_url: avatarUrl || null
      });
    }
    return normalized;
  }, [locations, me, lastPosition, userId, label, avatarUrl]);

  useEffect(() => {
    const currentIds = new Set(displayLocations.map((loc) => loc.user_id));
    const previousIds = lastLocationIdsRef.current;
    currentIds.forEach((id) => {
      if (!previousIds.has(id) && id !== userId) {
        const newcomer = displayLocations.find((loc) => loc.user_id === id);
        const name = newcomer?.label || id;
        addToast(`${name} is now online`, "success");
        pushNotification("New person nearby", name);
      }
    });
    lastLocationIdsRef.current = currentIds;
  }, [addToast, displayLocations, pushNotification, userId]);

  const markers = useMemo(
    () =>
      displayLocations.map((loc) => {
        const icon = loc.avatar_url
          ? createPhotoIcon(loc.label || loc.user_id, loc.avatar_url)
          : createIcon(loc.label || loc.user_id, loc.user_id.length);
        return { ...loc, icon };
      }),
    [displayLocations]
  );

  const globalMessages = useMemo(
    () => messageFeed.filter((msg) => !msg.target_id),
    [messageFeed]
  );

  const directMessages = useMemo(() => {
    if (!activePeer) return [];
    return messageFeed.filter((msg) => {
      if (!msg.target_id) return false;
      return (
        (msg.sender_id === userId && msg.target_id === activePeer) ||
        (msg.sender_id === activePeer && msg.target_id === userId)
      );
    });
  }, [activePeer, messageFeed, userId]);

  const activeMessages = chatMode === "global" ? globalMessages : directMessages;
  const centerOnMe = () => {
    const target = me ? [me.lat, me.lon] : lastPosition;
    if (!target) return;
    setCenter(target);
    if (mapRef.current) {
      mapRef.current.setView(target, 16, { animate: true });
    }
  };

  useEffect(() => {
    if (!lastPosition || !mapRef.current) return;
    const map = mapRef.current;
    const current = map.getCenter();
    const next = L.latLng(lastPosition[0], lastPosition[1]);
    const distance = current.distanceTo(next);
    if (distance < 5) return;
    map.setView(lastPosition, map.getZoom(), { animate: true });
  }, [lastPosition]);

  return (
    <div className="app" data-panel={mobilePanel}>
      <header className="hero">
        <div className="hero-copy">
          <p className="eyebrow">Mikamo Geo</p>
          <h1>Live GPS circle with avatars</h1>
          <p className="subtitle">
            Connect phones, share location with friends, and see everyone on a real street map.
          </p>
          <div className="status">
            <span className={`dot ${status}`} />
            <span>{statusText}</span>
          </div>
          <div className="status meta-row">
            <span className={`dot ${wsStatus}`} />
            <span>
              {wsStatus === "open" ? "Realtime connected" : "Realtime reconnecting"}
            </span>
          </div>
          {error && <div className="error">{error}</div>}
        </div>
        <div className="card">
          <label>
            Your name
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name" />
          </label>
          <label>
            Avatar URL (optional)
            <input
              value={avatarUrl}
              onChange={(e) => setAvatarUrl(e.target.value)}
              placeholder="https://..."
            />
          </label>
          <label>
            User ID
            <input value={userId} onChange={(e) => setUserId(e.target.value)} />
          </label>
          <label>
            Backend URL
            <input value={apiBase} onChange={(e) => setApiBase(e.target.value)} />
          </label>
          <div className="pill">
            {me
              ? `You are at ${formatCoord(me.lat)}, ${formatCoord(me.lon)}`
              : lastPosition
              ? `You are at ${formatCoord(lastPosition[0])}, ${formatCoord(lastPosition[1])}`
              : "No position yet"}
          </div>
          <div className="pill subtle">
            {accuracy ? `Accuracy ~ ${Math.round(accuracy)}m` : "Accuracy: --"}
          </div>
          <div className="pill subtle">
            {lastUpdated ? `Updated ${lastUpdated.toLocaleTimeString()}` : "Updated --"}
          </div>
          <div className="pill subtle">
            {lastSync ? `Synced ${lastSync.toLocaleTimeString()}` : "Sync: --"}
          </div>
          {loadingLocations && <div className="pill subtle">Loading locations…</div>}
          <button className="ghost" onClick={requestNotifications}>
            {notificationState === "granted" ? "Notifications on" : "Enable notifications"}
          </button>
          <button className="action" onClick={centerOnMe}>
            Center on me
          </button>
        </div>
      </header>

      <nav className="mobile-nav">
        {MOBILE_PANELS.map((panel) => (
          <button
            key={panel}
            className={mobilePanel === panel ? "active" : ""}
            onClick={() => setMobilePanel(panel)}
          >
            {panel === "map" && "Map"}
            {panel === "people" && "People"}
            {panel === "chat" && "Chat"}
          </button>
        ))}
      </nav>

      <section className="map-shell panel-map">
        <MapContainer
          center={center}
          zoom={16}
          className="map"
          whenCreated={(m) => (mapRef.current = m)}
          preferCanvas
        >
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            maxZoom={19}
            detectRetina
          />
          {me && accuracy && (
            <Circle center={[me.lat, me.lon]} radius={accuracy} pathOptions={{ color: "#ff7a00" }} />
          )}
          {markers.map((loc) => {
            const hasAvatar = Boolean(loc.avatar_url);
            const position = [loc.lat, loc.lon];
            return hasAvatar ? (
              <Marker key={loc.user_id} position={position} icon={loc.icon}>
                <Popup>
                  <strong>{loc.label || loc.user_id}</strong>
                  <div>{formatCoord(loc.lat)}, {formatCoord(loc.lon)}</div>
                </Popup>
              </Marker>
            ) : (
              <CircleMarker
                key={loc.user_id}
                center={position}
                radius={12}
                pathOptions={{
                  color: colorFromId(loc.user_id),
                  fillColor: colorFromId(loc.user_id),
                  fillOpacity: 0.8
                }}
              >
                <Popup>
                  <strong>{loc.label || loc.user_id}</strong>
                  <div>{formatCoord(loc.lat)}, {formatCoord(loc.lon)}</div>
                </Popup>
              </CircleMarker>
            );
          })}
        </MapContainer>
      </section>

      <section className="people panel-people">
        <h2>People nearby</h2>
        <div className="people-grid">
          {displayLocations.length === 0 && (
            <div className="empty">No one yet. Share your location to appear.</div>
          )}
          {displayLocations.map((loc) => (
            <div className="person-card" key={loc.user_id}>
              <img
                src={loc.avatar_url || svgDataUrl(loc.user_id.length)}
                alt={loc.label || loc.user_id}
              />
              <div>
                <strong>{loc.label || loc.user_id}</strong>
                <div className="meta">
                  {isNumber(loc.lat) ? loc.lat.toFixed(4) : "--"}, {isNumber(loc.lon) ? loc.lon.toFixed(4) : "--"}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="chat panel-chat">
        <div className="chat-head">
          <div>
            <h2>Chat</h2>
            <p className="subtitle small">
              {chatMode === "global"
                ? "Global room for everyone"
                : activePeer
                ? `Direct chat with ${activePeer}`
                : "Pick someone for direct chat"}
            </p>
          </div>
          <div className="chat-tabs">
            <button
              className={chatMode === "global" ? "active" : ""}
              onClick={() => setChatMode("global")}
            >
              Global
            </button>
            <button
              className={chatMode === "direct" ? "active" : ""}
              onClick={() => setChatMode("direct")}
            >
              Direct
            </button>
          </div>
        </div>
        {chatMode === "direct" && (
          <div className="peer-list">
            {displayLocations
              .filter((loc) => loc.user_id !== userId)
              .map((loc) => (
                <button
                  key={loc.user_id}
                  className={activePeer === loc.user_id ? "active" : ""}
                  onClick={() => setActivePeer(loc.user_id)}
                >
                  <img
                    src={loc.avatar_url || svgDataUrl(loc.user_id.length)}
                    alt={loc.label || loc.user_id}
                  />
                  <span>{loc.label || loc.user_id}</span>
                </button>
              ))}
            {displayLocations.filter((loc) => loc.user_id !== userId).length === 0 && (
              <div className="empty">No one to message yet.</div>
            )}
          </div>
        )}
        <div className="chat-body">
          {activeMessages.length === 0 && (
            <div className="empty">
              {chatMode === "global"
                ? "Be the first to say hi."
                : "No messages yet."}
            </div>
          )}
          {activeMessages.map((msg) => (
            <div
              key={msg.id}
              className={`chat-bubble ${msg.sender_id === userId ? "mine" : ""}`}
            >
              <div className="chat-meta">
                <strong>{msg.sender_label || msg.sender_id}</strong>
                <span>{new Date(msg.created_at).toLocaleTimeString()}</span>
              </div>
              <p>{msg.text}</p>
            </div>
          ))}
        </div>
        <form className="chat-input" onSubmit={sendMessage}>
          <input
            value={messageText}
            onChange={(e) => setMessageText(e.target.value)}
            placeholder={chatMode === "global" ? "Message everyone..." : "Write a direct message..."}
          />
          <button type="submit" className="action">
            Send
          </button>
        </form>
      </section>

      <div className="toast-stack">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast ${toast.tone}`}>
            {toast.text}
          </div>
        ))}
      </div>
    </div>
  );
}
