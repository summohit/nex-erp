# MIRA Chat calls: LiveKit on the VPS (plan, 21 Dec 2026)

Server: 94.136.188.176 (Ubuntu 24.04, 8 cores, 23 GB RAM, Docker 29, nginx 1.24, certbot 2.9).
Checked 21 Dec: ports 7880, 7881, 3478 are free; `ufw` is inactive (the hosting panel may still have its own firewall).

## 1. DNS (you, in GoDaddy: ces-pl.com uses domaincontrol.com)

| Type | Name | Value | TTL |
|---|---|---|---|
| A | `rtc` | `94.136.188.176` | 600 |

`rtc.ces-pl.com` does not exist yet. Everything below waits for it.

## 2. LiveKit container (me, with your yes)

`/opt/livekit/livekit.yaml` (keys generated on the server, never shown in chat):

```yaml
port: 7880                # signalling, only on 127.0.0.1; nginx adds SSL
bind_addresses: ["127.0.0.1"]
rtc:
  tcp_port: 7881          # fallback when UDP is blocked
  port_range_start: 50000 # audio/video over UDP
  port_range_end: 50200
  use_external_ip: true
turn:
  enabled: true           # built-in relay for strict office / mobile networks
  udp_port: 3478
keys:
  <generated key>: <generated secret>
```

```bash
docker run -d --name livekit --restart unless-stopped --network host \
  -v /opt/livekit/livekit.yaml:/etc/livekit.yaml livekit/livekit-server:v1.14 --config /etc/livekit.yaml
```

Sized for up to 25 people per call; uses about 1 core and under 1 GB RAM for a 25-person call.

## 3. nginx + SSL (me)

New site `rtc.ces-pl.com` → `proxy_pass http://127.0.0.1:7880` with WebSocket upgrade headers,
then `certbot --nginx -d rtc.ces-pl.com`. Existing sites are not touched.

## 4. Firewall / hosting panel (you, if the host has one)

Allow inbound: **TCP 7881**, **UDP 3478**, **UDP 50000–50200**. (80/443 are already open.)

## 5. Backend settings on the server (me)

Add to the server `backend/.env` (not committed):

```
LIVEKIT_URL=http://127.0.0.1:7880
LIVEKIT_PUBLIC_URL=wss://rtc.ces-pl.com
LIVEKIT_API_KEY=<same generated key>
LIVEKIT_API_SECRET=<same generated secret>
```

then restart the backend (pm2).

## 6. Test

Two people on https://mira.ces-pl.com/chat, one on office Wi-Fi and one on mobile data, audio + video + screen share.

## Undo

`docker rm -f livekit`, remove the nginx site, delete the four `.env` lines, restart the backend. Calls then show
"Calls are not set up on this server yet."
