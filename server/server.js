"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");

const PORT = Number(process.env.PORT || 8080);
const FRONTEND_INDEX = path.resolve(__dirname, "../frontend/index.html");

// Simple HTTP server: healthcheck + optional all-in-one static frontend serving
const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/health") {
    res.writeHead(200, {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*"
    });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, uptime: Math.round(process.uptime()) }));
    return;
  }

  if (urlPath === "/" || urlPath === "/index.html") {
    if (fs.existsSync(FRONTEND_INDEX)) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      fs.createReadStream(FRONTEND_INDEX).pipe(res);
      return;
    }
  }

  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Pro 8-Ball WebSocket Server is running.\n");
});

const wss = new WebSocketServer({ server });

/**
 * In-memory rooms map:
 * roomCode -> {
 *   code: string,
 *   seats: { 1: WebSocket | null, 2: WebSocket | null },
 *   profiles: { 1: object | null, 2: object | null },
 *   spectators: Set<WebSocket>,
 *   lastSnapshot: object | null,
 *   createdAt: number,
 *   updatedAt: number
 * }
 */
const rooms = new Map();

function generateRoomCode() {
  for (let i = 0; i < 100; i++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function safeSend(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room, payload, excludeWs = null) {
  const raw = JSON.stringify(payload);
  for (const seat of [1, 2]) {
    const client = room.seats[seat];
    if (client && client !== excludeWs && client.readyState === 1) {
      client.send(raw);
    }
  }
  for (const spec of room.spectators) {
    if (spec !== excludeWs && spec.readyState === 1) {
      spec.send(raw);
    }
  }
}

function getRoomSummary(room) {
  return {
    code: room.code,
    seatsOccupied: {
      1: Boolean(room.seats[1] && room.seats[1].readyState === 1),
      2: Boolean(room.seats[2] && room.seats[2].readyState === 1)
    },
    profiles: room.profiles,
    spectatorCount: room.spectators.size
  };
}

function cleanupRoomIfEmpty(code) {
  const room = rooms.get(code);
  if (!room) return;
  const hasP1 = Boolean(room.seats[1]);
  const hasP2 = Boolean(room.seats[2]);
  if (!hasP1 && !hasP2 && room.spectators.size === 0) {
    rooms.delete(code);
  }
}

function leaveCurrentRoom(ws) {
  const code = ws._roomCode;
  if (!code) return;
  const room = rooms.get(code);
  if (!room) {
    ws._roomCode = null;
    ws._seat = null;
    return;
  }

  const prevSeat = ws._seat;
  if (prevSeat === 1 || prevSeat === 2) {
    if (room.seats[prevSeat] === ws) {
      room.seats[prevSeat] = null;
    }
    broadcastRoom(room, {
      type: "peer_left",
      seat: prevSeat,
      room: getRoomSummary(room)
    }, ws);
  } else {
    room.spectators.delete(ws);
    broadcastRoom(room, {
      type: "room_update",
      room: getRoomSummary(room)
    }, ws);
  }

  ws._roomCode = null;
  ws._seat = null;
  room.updatedAt = Date.now();
  cleanupRoomIfEmpty(code);
}

function createOrJoinRoom(ws, requestedCode, profile, preferCreate) {
  leaveCurrentRoom(ws);

  let code = String(requestedCode || "").trim().replace(/[^0-9A-Za-z]/g, "").slice(0, 8);
  let room;

  if (preferCreate || !code) {
    code = code && !rooms.has(code) ? code : generateRoomCode();
    room = {
      code,
      seats: { 1: null, 2: null },
      profiles: { 1: null, 2: null },
      spectators: new Set(),
      lastSnapshot: null,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    rooms.set(code, room);
  } else {
    room = rooms.get(code);
    if (!room) {
      // Auto-create when joining via shared link if server just restarted
      room = {
        code,
        seats: { 1: null, 2: null },
        profiles: { 1: null, 2: null },
        spectators: new Set(),
        lastSnapshot: null,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      rooms.set(code, room);
    }
  }

  let seat = "spectator";
  if (!room.seats[1]) {
    room.seats[1] = ws;
    room.profiles[1] = profile || null;
    seat = 1;
  } else if (!room.seats[2]) {
    room.seats[2] = ws;
    room.profiles[2] = profile || null;
    seat = 2;
  } else {
    room.spectators.add(ws);
  }

  ws._roomCode = code;
  ws._seat = seat;
  room.updatedAt = Date.now();

  safeSend(ws, {
    type: "joined",
    seat,
    room: getRoomSummary(room),
    snapshot: room.lastSnapshot
  });

  broadcastRoom(room, {
    type: "room_update",
    room: getRoomSummary(room)
  }, ws);
}

wss.on("connection", (ws) => {
  ws.isAlive = true;
  ws._roomCode = null;
  ws._seat = null;

  ws.on("pong", () => { ws.isAlive = true; });

  ws.on("message", (data) => {
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }

    switch (msg.type) {
      case "ping":
        safeSend(ws, { type: "pong", ts: msg.ts || Date.now() });
        break;

      case "create_room":
        createOrJoinRoom(ws, msg.code, msg.profile, true);
        break;

      case "join_room":
        createOrJoinRoom(ws, msg.code, msg.profile, false);
        break;

      case "leave_room":
        leaveCurrentRoom(ws);
        safeSend(ws, { type: "left" });
        break;

      case "profile": {
        const room = rooms.get(ws._roomCode);
        if (!room || (ws._seat !== 1 && ws._seat !== 2)) return;
        room.profiles[ws._seat] = msg.profile || null;
        room.updatedAt = Date.now();
        broadcastRoom(room, {
          type: "room_update",
          room: getRoomSummary(room)
        });
        break;
      }

      // High-frequency throttled aim & cue state relay (15Hz)
      case "aim": {
        const room = rooms.get(ws._roomCode);
        if (!room || (ws._seat !== 1 && ws._seat !== 2)) return;
        broadcastRoom(room, {
          type: "aim",
          seat: ws._seat,
          aimAngle: msg.aimAngle,
          power: msg.power,
          spinX: msg.spinX,
          spinY: msg.spinY
        }, ws);
        break;
      }

      // Ball-in-hand cue position sync
      case "bih_move": {
        const room = rooms.get(ws._roomCode);
        if (!room || (ws._seat !== 1 && ws._seat !== 2)) return;
        broadcastRoom(room, {
          type: "bih_move",
          seat: ws._seat,
          x: msg.x,
          y: msg.y
        }, ws);
        break;
      }

      // Deterministic shot command sync (runs exact same 480Hz physics locally on both phones)
      case "shot": {
        const room = rooms.get(ws._roomCode);
        if (!room || (ws._seat !== 1 && ws._seat !== 2)) return;
        room.updatedAt = Date.now();
        broadcastRoom(room, {
          type: "shot",
          seat: ws._seat,
          angle: msg.angle,
          powerNorm: msg.powerNorm,
          spinX: msg.spinX,
          spinY: msg.spinY
        }, ws);
        break;
      }

      // Authoritative state reconciliation after all balls come to rest
      case "state_sync": {
        const room = rooms.get(ws._roomCode);
        if (!room || (ws._seat !== 1 && ws._seat !== 2)) return;
        room.lastSnapshot = msg.snapshot || null;
        room.updatedAt = Date.now();
        broadcastRoom(room, {
          type: "state_sync",
          seat: ws._seat,
          snapshot: msg.snapshot
        }, ws);
        break;
      }

      // Reset rack / next rack / rematch sync
      case "rack_reset": {
        const room = rooms.get(ws._roomCode);
        if (!room || (ws._seat !== 1 && ws._seat !== 2)) return;
        room.lastSnapshot = msg.snapshot || null;
        room.updatedAt = Date.now();
        broadcastRoom(room, {
          type: "rack_reset",
          seat: ws._seat,
          resetMatch: Boolean(msg.resetMatch),
          nextBreaker: msg.nextBreaker,
          rackNumber: msg.rackNumber,
          snapshot: msg.snapshot
        }, ws);
        break;
      }

      default:
        break;
    }
  });

  ws.on("close", () => leaveCurrentRoom(ws));
  ws.on("error", () => leaveCurrentRoom(ws));
});

// Keepalive heartbeat & stale room GC (every 30s)
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now - room.updatedAt > 1000 * 60 * 60 * 3) {
      rooms.delete(code);
    }
  }
}, 30000);

wss.on("close", () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`[Pro 8-Ball] Server listening on port ${PORT}`);
});
