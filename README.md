# 🚇 Aeyron Tunnel

A lightweight, self-hosted HTTP tunneling tool — your own replacement for ngrok/localtunnel.

Expose any local server to the internet through an HTTPS URL you control.

## Architecture

```
Internet User                    Your Cloud VPS                    Your Laptop
     │                               │                                │
     │  HTTPS Request                │                                │
     ├──────────────────────────────►│  Relay Server (:4040)          │
     │  GET /t/abc123/api/users      │       │                        │
     │                               │       │  WebSocket             │
     │                               │       ├───────────────────────►│  Tunnel Client
     │                               │       │                        │       │
     │                               │       │                        │       │  HTTP Request
     │                               │       │                        │       ├──►  localhost:3000
     │                               │       │                        │       │
     │                               │       │  Response via WS       │  ◄────┤  Response
     │  ◄──────────────────────────  │  ◄────┤                        │       │
     │  JSON Response                │       │                        │       │
```

## Two Components

| Component       | What it does                                    | Where it runs             |
| --------------- | ----------------------------------------------- | ------------------------- |
| **Relay Server** | Accepts public HTTP requests & routes via WS   | Cloud VPS / Render / Railway |
| **Tunnel Client** | Connects to relay, forwards to localhost      | Your local machine        |

---

## Quick Start (Local Testing)

### 1. Start the Relay Server

```bash
cd aeyron-tunnel
npm run dev:server
```

The relay starts on `http://localhost:4040`.

### 2. Start Your App (e.g., NestJS)

```bash
# In another terminal
npm run start:dev
# App runs on localhost:3000
```

### 3. Start the Tunnel Client

```bash
# In another terminal
cd aeyron-tunnel
npm run dev:tunnel -- --port 3000
```

You'll see output like:

```
  🚇  Aeyron Tunnel Client
  ─────────────────────────────────────────────────
  ✔ Connected to relay server
  ℹ Forwarding traffic to localhost:3000

  ╔══════════════════════════════════════════════════╗
  ║   🌍  Tunnel is LIVE!                            ║
  ╠══════════════════════════════════════════════════╣
  ║  Public URL : http://localhost:4040/t/a1b2c3d4   ║
  ║  Forwarding : localhost:3000                     ║
  ║  Tunnel ID  : a1b2c3d4                           ║
  ╚══════════════════════════════════════════════════╝
```

### 4. Access Your Server

Now open the **Public URL** in any browser — the request flows through the relay to your local server!

```bash
curl http://localhost:4040/t/a1b2c3d4/api/v1/auth/login
```

---

## Deploy for Real HTTPS

### Deploy Relay Server to Render (Free)

1. Push your code to GitHub
2. Create a new **Web Service** on [render.com](https://render.com)
3. Set:
   - **Build Command**: `cd aeyron-tunnel && npm install && npm run build`
   - **Start Command**: `cd aeyron-tunnel && npm run server`
   - **Environment Variables**:
     - `PORT` = `4040`
     - `PUBLIC_DOMAIN` = `https://your-service.onrender.com`

4. Render gives you automatic HTTPS!

### Connect from Local

```bash
cd aeyron-tunnel
npm run dev:tunnel -- --port 3000 --server wss://your-service.onrender.com/ws
```

Now your local server is live at:
```
https://your-service.onrender.com/t/{tunnelId}/api/v1/...
```

---

## CLI Reference

### Relay Server

```bash
# Environment variables:
PORT=4040              # Server port
HOST=0.0.0.0           # Bind address
PUBLIC_DOMAIN=https://  # Public URL shown to clients

npm run dev:server     # Development (with hot reload)
npm run server         # Production (after build)
```

### Tunnel Client

```bash
npm run dev:tunnel -- [options]

Options:
  -p, --port <number>    Local port to expose (required)
  -s, --server <url>     Relay WebSocket URL (default: ws://localhost:4040/ws)
  -h, --host <hostname>  Local hostname (default: localhost)
```

### Examples

```bash
# Expose your NestJS backend
npm run dev:tunnel -- --port 3000

# Expose the Vite dev server
npm run dev:tunnel -- --port 5173

# Connect to a deployed relay
npm run dev:tunnel -- --port 3000 --server wss://my-relay.onrender.com/ws
```

---

## Features

- **Auto-reconnect** — If the connection drops, the client automatically tries to reconnect with exponential backoff
- **Request logging** — Every proxied request is logged with method, path, status code, and latency
- **Heartbeat** — WebSocket ping/pong keeps the connection alive through NATs/proxies
- **30s timeout** — Requests that don't get a response in 30 seconds return 504
- **Binary support** — Request/response bodies are base64-encoded for safe WebSocket transport
- **Zero config** — The client only needs a port number and server URL
