#!/usr/bin/env node
// ──────────────────────────────────────────────────────────────
// Aeyron Tunnel — CLI Client
//
// Run this locally to expose your development server to the
// internet through the Aeyron Tunnel Relay.
//
// Usage:
//   npx tsx src/client/index.ts --port 3000 --server wss://your-relay.com/ws
//
// Traffic Flow:
//   Internet → Relay Server → WebSocket → THIS CLIENT → localhost:PORT
// ──────────────────────────────────────────────────────────────

import { Command } from 'commander';
import WebSocket from 'ws';
import http from 'http';
import chalk from 'chalk';
import type {
    TunnelMessage,
    TunnelRequest,
    TunnelResponse,
} from '../shared/protocol.js';

const program = new Command();

program
    .name('aeyron-tunnel')
    .description('Expose your local server to the internet')
    .version('1.0.0')
    .requiredOption('-p, --port <number>', 'Local port to expose', parseInt)
    .option('-s, --server <url>', 'Tunnel relay server WebSocket URL', 'ws://localhost:4040/ws')
    .option('-h, --host <hostname>', 'Local hostname', 'localhost')
    .parse(process.argv);

const opts = program.opts<{
    port: number;
    server: string;
    host: string;
}>();

const LOCAL_PORT = opts.port;
const LOCAL_HOST = opts.host;
const SERVER_URL = opts.server;

// ── Pretty Logging ───────────────────────────────────────────
const log = {
    info: (msg: string) => console.log(chalk.cyan('  ℹ ') + msg),
    success: (msg: string) => console.log(chalk.green('  ✔ ') + msg),
    error: (msg: string) => console.log(chalk.red('  ✖ ') + msg),
    request: (method: string, path: string, status: number, ms: number) => {
        const methodColor =
            method === 'GET'
                ? chalk.green
                : method === 'POST'
                    ? chalk.yellow
                    : method === 'DELETE'
                        ? chalk.red
                        : chalk.blue;

        const statusColor = status < 300 ? chalk.green : status < 400 ? chalk.cyan : status < 500 ? chalk.yellow : chalk.red;

        console.log(
            chalk.gray('  → ') +
            methodColor(method.padEnd(7)) +
            chalk.white(path.padEnd(40)) +
            statusColor(String(status)) +
            chalk.gray(` ${ms}ms`),
        );
    },
};

// ── Connection ───────────────────────────────────────────────
let reconnectAttempts = 0;
const MAX_RECONNECT_DELAY = 30_000;

function connect() {
    log.info(`Connecting to relay: ${chalk.underline(SERVER_URL)}`);

    const ws = new WebSocket(SERVER_URL);

    ws.on('open', () => {
        reconnectAttempts = 0;
        log.success('Connected to relay server');
        log.info(`Forwarding traffic to ${chalk.bold(`${LOCAL_HOST}:${LOCAL_PORT}`)}`);
        log.info('Waiting for tunnel assignment...');
    });

    ws.on('message', async (data) => {
        try {
            const msg: TunnelMessage = JSON.parse(data.toString());

            switch (msg.type) {
                case 'connected':
                    console.log('');
                    console.log(chalk.bold.green('  ╔══════════════════════════════════════════════════╗'));
                    console.log(chalk.bold.green('  ║') + chalk.bold('   🌍  Tunnel is LIVE!                            ') + chalk.bold.green('║'));
                    console.log(chalk.bold.green('  ╠══════════════════════════════════════════════════╣'));
                    console.log(chalk.bold.green('  ║') + `  Public URL : ${chalk.underline.cyan(msg.publicUrl)}`.padEnd(59) + chalk.bold.green('║'));
                    console.log(chalk.bold.green('  ║') + `  Forwarding : ${LOCAL_HOST}:${LOCAL_PORT}`.padEnd(50) + chalk.bold.green('║'));
                    console.log(chalk.bold.green('  ║') + `  Tunnel ID  : ${msg.tunnelId}`.padEnd(50) + chalk.bold.green('║'));
                    console.log(chalk.bold.green('  ╚══════════════════════════════════════════════════╝'));
                    console.log('');
                    console.log(chalk.gray('  Requests will appear below:'));
                    console.log(chalk.gray('  ─────────────────────────────────────────────────'));
                    break;

                case 'request':
                    await handleTunnelRequest(ws, msg);
                    break;

                case 'ping':
                    ws.send(JSON.stringify({ type: 'pong' }));
                    break;
            }
        } catch (err) {
            log.error(`Failed to process message: ${err}`);
        }
    });

    ws.on('close', () => {
        log.error('Disconnected from relay server');
        scheduleReconnect();
    });

    ws.on('error', (err) => {
        log.error(`WebSocket error: ${err.message}`);
    });
}

function scheduleReconnect() {
    reconnectAttempts++;
    const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), MAX_RECONNECT_DELAY);
    log.info(`Reconnecting in ${delay / 1000}s... (attempt ${reconnectAttempts})`);
    setTimeout(connect, delay);
}

// ── Request Forwarding ───────────────────────────────────────
async function handleTunnelRequest(ws: WebSocket, req: TunnelRequest) {
    const start = Date.now();

    return new Promise<void>((resolve) => {
        const options: http.RequestOptions = {
            hostname: LOCAL_HOST,
            port: LOCAL_PORT,
            path: req.path,
            method: req.method,
            headers: { ...req.headers },
        };

        // Remove hop-by-hop / problematic headers
        const hdrs = options.headers as Record<string, string | string[] | undefined>;
        delete hdrs['host'];
        delete hdrs['connection'];
        delete hdrs['transfer-encoding'];

        const proxyReq = http.request(options, (proxyRes) => {
            const chunks: Buffer[] = [];

            proxyRes.on('data', (chunk: Buffer) => chunks.push(chunk));

            proxyRes.on('end', () => {
                const bodyBuffer = Buffer.concat(chunks);
                const ms = Date.now() - start;

                log.request(req.method, req.path, proxyRes.statusCode || 500, ms);

                const tunnelRes: TunnelResponse = {
                    type: 'response',
                    requestId: req.requestId,
                    statusCode: proxyRes.statusCode || 500,
                    headers: proxyRes.headers as Record<string, string | string[]>,
                    body: bodyBuffer.length > 0 ? bodyBuffer.toString('base64') : undefined,
                };

                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify(tunnelRes));
                }
                resolve();
            });
        });

        proxyReq.on('error', (err) => {
            const ms = Date.now() - start;
            log.request(req.method, req.path, 502, ms);
            log.error(`  Local server error: ${err.message}`);

            const tunnelRes: TunnelResponse = {
                type: 'response',
                requestId: req.requestId,
                statusCode: 502,
                headers: { 'content-type': 'application/json' },
                body: Buffer.from(
                    JSON.stringify({
                        error: 'Bad Gateway',
                        message: `Could not connect to local server at ${LOCAL_HOST}:${LOCAL_PORT}`,
                        detail: err.message,
                    }),
                ).toString('base64'),
            };

            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify(tunnelRes));
            }
            resolve();
        });

        // Forward the request body
        if (req.body) {
            proxyReq.write(Buffer.from(req.body, 'base64'));
        }
        proxyReq.end();
    });
}

// ── Start ────────────────────────────────────────────────────
console.log('');
console.log(chalk.bold('  🚇  Aeyron Tunnel Client'));
console.log(chalk.gray('  ─────────────────────────────────────────────────'));
connect();

// Graceful shutdown
process.on('SIGINT', () => {
    console.log('');
    log.info('Shutting down tunnel...');
    process.exit(0);
});
