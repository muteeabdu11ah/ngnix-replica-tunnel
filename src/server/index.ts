#!/usr/bin/env node
// ──────────────────────────────────────────────────────────────
// Aeyron Tunnel — Relay Server
//
// Deploy this to any cloud platform (Render, Railway, Fly.io,
// or your own VPS). It accepts WebSocket connections from
// tunnel clients and forwards incoming HTTP traffic to them.
//
//  Traffic Flow:
//  Internet → HTTPS → Relay Server → WebSocket → Local Client
// ──────────────────────────────────────────────────────────────

import express from 'express';
import { createServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { nanoid } from 'nanoid';
import type {
    TunnelRequest,
    TunnelResponse,
    TunnelConnected,
    TunnelMessage,
} from '../shared/protocol.js';

// ── Config ───────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT || '4040', 10);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DOMAIN = process.env.PUBLIC_DOMAIN || `http://localhost:${PORT}`;

// ── State ────────────────────────────────────────────────────

/** Maps tunnelId → WebSocket client */
const tunnels = new Map<string, WebSocket>();

/**
 * Maps requestId → Express response object.
 * When the client sends the response back, we flush it here.
 */
const pendingRequests = new Map<
    string,
    {
        res: express.Response;
        timer: ReturnType<typeof setTimeout>;
    }
>();

// ── Express App ──────────────────────────────────────────────
const app = express();

// Landing page
app.get('/', (_req, res) => {
    res.json({
        name: 'Aeyron Tunnel Relay',
        version: '1.0.0',
        activeTunnels: tunnels.size,
        usage: 'Connect a client with: aeyron-tunnel --port 3000 --server <this-url>',
    });
});

// Health check
app.get('/health', (_req, res) => {
    res.json({ status: 'ok', tunnels: tunnels.size });
});

// ── Tunnel HTTP handler ──────────────────────────────────────
// All requests to /t/<tunnelId>/... are forwarded to the client.
// Using app.use middleware to avoid Express v5 path-to-regexp wildcard issues.
app.use('/t', (req, res) => {
    // Extract tunnelId from the URL: /tunnelId/rest/of/path
    const urlParts = req.url.split('/').filter(Boolean);
    const tunnelId = urlParts[0];

    if (!tunnelId) {
        res.status(400).json({ error: 'Missing tunnel ID in URL' });
        return;
    }

    const ws = tunnels.get(tunnelId);

    if (!ws || ws.readyState !== WebSocket.OPEN) {
        res.status(502).json({
            error: 'Tunnel not found or disconnected',
            tunnelId,
        });
        return;
    }

    // Collect the raw body
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
        const requestId = nanoid(12);
        const bodyBuffer = Buffer.concat(chunks);

        // Build the forwarded path (strip /tunnelId prefix)
        const forwardPath = '/' + urlParts.slice(1).join('/') || '/';

        const tunnelReq: TunnelRequest = {
            type: 'request',
            requestId,
            method: req.method,
            path: forwardPath,
            headers: req.headers as Record<string, string | string[]>,
            body: bodyBuffer.length > 0 ? bodyBuffer.toString('base64') : undefined,
        };

        // Set a timeout for the response (30 seconds)
        const timer = setTimeout(() => {
            pendingRequests.delete(requestId);
            if (!res.headersSent) {
                res.status(504).json({ error: 'Tunnel client did not respond in time' });
            }
        }, 30_000);

        pendingRequests.set(requestId, { res, timer });

        // Send the request to the client through WebSocket
        ws.send(JSON.stringify(tunnelReq));
    });
});

// ── HTTP + WebSocket Server ──────────────────────────────────
const server = createServer(app);

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws) => {
    const tunnelId = nanoid(8);
    tunnels.set(tunnelId, ws);

    const publicUrl = `${PUBLIC_DOMAIN}/t/${tunnelId}`;
    console.log(`✅ Tunnel connected: ${tunnelId} → ${publicUrl}`);

    // Tell the client its public URL
    const connMsg: TunnelConnected = {
        type: 'connected',
        tunnelId,
        publicUrl,
    };
    ws.send(JSON.stringify(connMsg));

    // Handle messages from the client
    ws.on('message', (data) => {
        try {
            const msg: TunnelMessage = JSON.parse(data.toString());

            if (msg.type === 'response') {
                const tunnelRes = msg as TunnelResponse;
                const pending = pendingRequests.get(tunnelRes.requestId);

                if (pending) {
                    clearTimeout(pending.timer);
                    pendingRequests.delete(tunnelRes.requestId);

                    // Set response headers
                    const headers = tunnelRes.headers || {};
                    for (const [key, value] of Object.entries(headers)) {
                        // Skip hop-by-hop headers
                        if (['transfer-encoding', 'connection'].includes(key.toLowerCase())) continue;
                        pending.res.setHeader(key, value);
                    }

                    // Send status and body
                    pending.res.status(tunnelRes.statusCode);
                    if (tunnelRes.body) {
                        pending.res.end(Buffer.from(tunnelRes.body, 'base64'));
                    } else {
                        pending.res.end();
                    }
                }
            }

            if (msg.type === 'pong') {
                // Heartbeat acknowledged, client is alive
            }
        } catch (err) {
            console.error('Invalid message from client:', err);
        }
    });

    // Heartbeat: ping every 25 seconds
    const heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
        }
    }, 25_000);

    ws.on('close', () => {
        clearInterval(heartbeat);
        tunnels.delete(tunnelId);
        console.log(`❌ Tunnel disconnected: ${tunnelId}`);
    });

    ws.on('error', (err) => {
        console.error(`Tunnel ${tunnelId} error:`, err.message);
        clearInterval(heartbeat);
        tunnels.delete(tunnelId);
    });
});

// ── Start ────────────────────────────────────────────────────
server.listen(PORT, HOST, () => {
    console.log('');
    console.log('  ╔══════════════════════════════════════════╗');
    console.log('  ║       🚇  Aeyron Tunnel Relay  🚇       ║');
    console.log('  ╠══════════════════════════════════════════╣');
    console.log(`  ║  Listening on  : ${HOST}:${PORT}`.padEnd(45) + '║');
    console.log(`  ║  Public domain : ${PUBLIC_DOMAIN}`.padEnd(45) + '║');
    console.log(`  ║  WebSocket     : ws://${HOST}:${PORT}/ws`.padEnd(45) + '║');
    console.log('  ╚══════════════════════════════════════════╝');
    console.log('');
    console.log('  Waiting for tunnel clients to connect...');
    console.log('');
});
