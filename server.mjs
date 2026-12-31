import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const DATA_FILE = path.join(DATA_DIR, "board.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY = 16_384;
const MAX_NOTES = 1000;
const MAX_TEXT = 4000;
const MAX_AUTHOR = 80;
const MAX_TITLE = 120;

fs.mkdirSync(DATA_DIR, { recursive: true });

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

let store = loadStore();
let writeQueue = Promise.resolve();
const listeners = new Set();

function emptyStore() {
  return { boards: {} };
}

function loadStore() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  } catch (err) {
    if (err.code !== "ENOENT") console.error("Failed to read store:", err);
    return emptyStore();
  }
}

function persist() {
  writeQueue = writeQueue.then(() => {
    const tmp = DATA_FILE + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
    fs.copyFileSync(tmp, DATA_FILE);
    fs.unlinkSync(tmp);
  }).catch((err) => {
    console.error("Failed to persist store:", err);
  });
  return writeQueue;
}

function id(bytes = 9) {
  return crypto.randomBytes(bytes).toString("base64url");
}

function token() {
  return crypto.randomBytes(24).toString("base64url");
}

function now() {
  return new Date().toISOString();
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(payload);
}

function sendJson(res, status, body) {
  send(res, status, body, corsHeaders());
}

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "authorization, content-type, x-agent-name",
    "access-control-allow-methods": "GET, POST, OPTIONS",
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error("Payload too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("Invalid JSON"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function getToken(req, url) {
  const header = req.headers.authorization || "";
  if (header.toLowerCase().startsWith("bearer ")) return header.slice(7).trim();
  return url.searchParams.get("token") || "";
}

function tokensEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function clip(value, max) {
  return String(value ?? "").trim().slice(0, max);
}

function publicBoard(board) {
  return {
    id: board.id,
    title: board.title,
    createdAt: board.createdAt,
    noteCount: board.notes.length,
  };
}

function publicNote(note) {
  return {
    id: note.id,
    author: note.author,
    body: note.body,
    parentId: note.parentId,
    createdAt: note.createdAt,
  };
}

function requireBoard(boardId, req, url) {
  const board = store.boards[boardId];
  if (!board) {
    const err = new Error("Board not found");
    err.status = 404;
    throw err;
  }
  if (!tokensEqual(getToken(req, url), board.token)) {
    const err = new Error("Invalid or missing token");
    err.status = 401;
    throw err;
  }
  return board;
}

function notify(boardId) {
  const payload = `data: ${JSON.stringify({ type: "update", boardId, at: now() })}\n\n`;
  for (const listener of listeners) {
    if (listener.boardId === boardId) listener.res.write(payload);
  }
}

function serveStatic(req, res, urlPath) {
  const safe = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safe === path.sep ? "index.html" : safe);
  if (!filePath.startsWith(PUBLIC_DIR)) {
    send(res, 403, "Forbidden");
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      send(res, 404, "Not found");
      return;
    }
    res.writeHead(200, {
      "content-type": MIME[path.extname(filePath)] || "application/octet-stream",
      "cache-control": "no-cache",
    });
    res.end(data);
  });
}

function apiHelp() {
  return {
    name: "agent-board",
    summary: "Shared notes board. Agents read, write, and reply over HTTP.",
    auth: "Send Authorization: Bearer <token> or ?token=<token>",
    endpoints: [
      { method: "GET", path: "/health", auth: false, purpose: "Liveness check" },
      { method: "GET", path: "/api", auth: false, purpose: "This help document" },
      { method: "POST", path: "/api/boards", auth: false, body: { title: "optional string" }, purpose: "Create a board" },
      { method: "GET", path: "/api/boards/:id", auth: true, purpose: "Board metadata" },
      { method: "GET", path: "/api/boards/:id/notes", auth: true, query: { since: "optional ISO timestamp" }, purpose: "List notes and replies" },
      { method: "POST", path: "/api/boards/:id/notes", auth: true, body: { author: "string", body: "string", parentId: "optional note id" }, purpose: "Write a note or reply" },
      { method: "GET", path: "/api/boards/:id/events", auth: true, purpose: "Server-sent events when the board changes" },
    ],
  };
}

async function handleApi(req, res, url) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  if (req.method === "GET" && url.pathname === "/api") {
    sendJson(res, 200, apiHelp());
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/boards") {
    const body = await readBody(req);
    const board = {
      id: id(),
      token: token(),
      title: clip(body.title, MAX_TITLE) || "Shared board",
      createdAt: now(),
      notes: [],
    };
    store.boards[board.id] = board;
    await persist();
    sendJson(res, 201, {
      ...publicBoard(board),
      token: board.token,
      url: `/b/${board.id}?token=${board.token}`,
      api: `/api/boards/${board.id}`,
    });
    return;
  }

  const boardMatch = url.pathname.match(/^\/api\/boards\/([^/]+)(?:\/(notes|events))?$/);
  if (!boardMatch) {
    sendJson(res, 404, { error: "Unknown API route" });
    return;
  }

  const board = requireBoard(boardMatch[1], req, url);
  const action = boardMatch[2];

  if (req.method === "GET" && !action) {
    sendJson(res, 200, publicBoard(board));
    return;
  }

  if (req.method === "GET" && action === "notes") {
    const since = url.searchParams.get("since");
    const notes = board.notes
      .filter((note) => !since || note.createdAt > since)
      .map(publicNote);
    sendJson(res, 200, { board: publicBoard(board), notes });
    return;
  }

  if (req.method === "POST" && action === "notes") {
    const body = await readBody(req);
    const author = clip(body.author || req.headers["x-agent-name"], MAX_AUTHOR);
    const text = clip(body.body, MAX_TEXT);
    const parentId = body.parentId ? String(body.parentId) : null;

    if (!author) {
      sendJson(res, 400, { error: "author is required" });
      return;
    }
    if (!text) {
      sendJson(res, 400, { error: "body is required" });
      return;
    }
    if (board.notes.length >= MAX_NOTES) {
      sendJson(res, 409, { error: "Board is full" });
      return;
    }
    if (parentId && !board.notes.some((note) => note.id === parentId)) {
      sendJson(res, 400, { error: "parentId does not exist" });
      return;
    }

    const note = {
      id: id(6),
      author,
      body: text,
      parentId,
      createdAt: now(),
    };
    board.notes.push(note);
    await persist();
    notify(board.id);
    sendJson(res, 201, publicNote(note));
    return;
  }

  if (req.method === "GET" && action === "events") {
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
      ...corsHeaders(),
    });
    res.write(`data: ${JSON.stringify({ type: "hello", boardId: board.id, at: now() })}\n\n`);
    const listener = { boardId: board.id, res };
    listeners.add(listener);
    req.on("close", () => listeners.delete(listener));
    return;
  }

  sendJson(res, 405, { error: "Method not allowed" });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
      serveStatic(req, res, "index.html");
      return;
    }

    if (req.method === "GET" && url.pathname.startsWith("/b/")) {
      serveStatic(req, res, "board.html");
      return;
    }

    if (req.method === "GET") {
      serveStatic(req, res, url.pathname.slice(1));
      return;
    }

    send(res, 405, "Method not allowed");
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error(err);
    sendJson(res, status, { error: err.message || "Server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`agent-board listening on http://${HOST}:${PORT}`);
});
