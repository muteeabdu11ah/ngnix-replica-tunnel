// ──────────────────────────────────────────────────────────────
// Shared protocol types for WebSocket communication between
// the Relay Server and the Tunnel Client.
// ──────────────────────────────────────────────────────────────

/** Server → Client: Here is an incoming HTTP request to forward */
export interface TunnelRequest {
    type: 'request';
    requestId: string;
    method: string;
    path: string;
    headers: Record<string, string | string[]>;
    body?: string; // base64 encoded
}

/** Client → Server: Here is the response from the local server */
export interface TunnelResponse {
    type: 'response';
    requestId: string;
    statusCode: number;
    headers: Record<string, string | string[]>;
    body?: string; // base64 encoded
}

/** Server → Client: Connection established, here is your public URL */
export interface TunnelConnected {
    type: 'connected';
    tunnelId: string;
    publicUrl: string;
}

/** Heartbeat ping/pong to keep the connection alive */
export interface TunnelPing {
    type: 'ping';
}

export interface TunnelPong {
    type: 'pong';
}

export type TunnelMessage =
    | TunnelRequest
    | TunnelResponse
    | TunnelConnected
    | TunnelPing
    | TunnelPong;
