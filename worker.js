// Screen Link - server side.
// Static files (index.html, style.css, app.js) are served from the public/ folder.
// This Worker only handles the WebSocket connections, via one Durable Object per code.

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const m = url.pathname.match(/^\/ws\/(\d{6})$/);
    if (m) {
      if (req.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected websocket", { status: 426 });
      }
      const stub = env.ROOM.get(env.ROOM.idFromName(m[1]));
      return stub.fetch(req);
    }
    return new Response("Not found", { status: 404 });
  },
};

// One Room per 6-digit code. Relays handshake messages between the host and its viewers.
export class Room {
  constructor(state, env) {
    this.state = state;
  }

  async fetch(req) {
    const role = new URL(req.url).searchParams.get("role");
    if (role === "host" && this.state.getWebSockets("host").length) {
      return new Response("Code in use", { status: 409 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    if (role === "host") {
      this.state.acceptWebSocket(server, ["host"]);
    } else {
      const id = crypto.randomUUID().slice(0, 8);
      this.state.acceptWebSocket(server, ["role:viewer", "id:" + id]);
      const host = this.state.getWebSockets("host")[0];
      if (!host) {
        server.send(JSON.stringify({ type: "error", reason: "no-room" }));
        server.close(1000, "no-room");
      } else {
        host.send(JSON.stringify({ type: "join", from: id }));
      }
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws, data) {
    let msg;
    try {
      msg = JSON.parse(typeof data === "string" ? data : new TextDecoder().decode(data));
    } catch (e) {
      return;
    }
    if (!msg || msg.type === "ping") return;
    const tags = this.state.getTags(ws);

    if (tags.includes("host")) {
      if (!msg.to || !["offer", "ice", "deny"].includes(msg.type)) return;
      for (const v of this.state.getWebSockets("id:" + msg.to)) {
        v.send(JSON.stringify(msg));
      }
    } else {
      if (!["answer", "ice"].includes(msg.type)) return;
      const idTag = tags.find((t) => t.startsWith("id:"));
      const host = this.state.getWebSockets("host")[0];
      if (host && idTag) {
        host.send(JSON.stringify({ ...msg, from: idTag.slice(3) }));
      }
    }
  }

  webSocketClose(ws) {
    const tags = this.state.getTags(ws);
    if (tags.includes("host")) {
      for (const v of this.state.getWebSockets("role:viewer")) {
        try {
          v.send(JSON.stringify({ type: "ended" }));
          v.close(1000, "ended");
        } catch (e) {}
      }
    } else {
      const idTag = tags.find((t) => t.startsWith("id:"));
      const host = this.state.getWebSockets("host")[0];
      if (host && idTag) {
        try {
          host.send(JSON.stringify({ type: "leave", from: idTag.slice(3) }));
        } catch (e) {}
      }
    }
  }

  webSocketError(ws) {
    try {
      ws.close();
    } catch (e) {}
    this.webSocketClose(ws);
  }
}
