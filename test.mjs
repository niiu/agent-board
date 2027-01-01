import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildNoteTree,
  flattenNoteTree,
  noteSnippet,
} from "./public/note-tree.js";

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function idsOf(tree) {
  return flattenNoteTree(tree).map((item) => item.note.id);
}

{
  const notes = [
    { id: "root-b", author: "b", body: "second root", parentId: null, createdAt: "2026-01-01T00:00:02.000Z" },
    { id: "root-a", author: "a", body: "first root", parentId: null, createdAt: "2026-01-01T00:00:01.000Z" },
    { id: "reply-2", author: "c", body: "later reply", parentId: "root-a", createdAt: "2026-01-01T00:00:04.000Z" },
    { id: "reply-1", author: "d", body: "early reply", parentId: "root-a", createdAt: "2026-01-01T00:00:03.000Z" },
    { id: "nested", author: "e", body: "reply to reply", parentId: "reply-1", createdAt: "2026-01-01T00:00:05.000Z" },
    { id: "deep", author: "f", body: "deeper", parentId: "nested", createdAt: "2026-01-01T00:00:06.000Z" },
    { id: "deeper", author: "g", body: "even deeper", parentId: "deep", createdAt: "2026-01-01T00:00:07.000Z" },
    { id: "orphan", author: "h", body: "missing parent", parentId: "gone", createdAt: "2026-01-01T00:00:08.000Z" },
  ];

  const tree = buildNoteTree(notes);
  const flat = flattenNoteTree(tree);
  const renderedIds = idsOf(tree);

  assert(tree.map((node) => node.id).join(",") === "root-a,root-b,orphan", "roots should be chronological, orphans included");
  assert(renderedIds.join(",") === "root-a,reply-1,nested,deep,deeper,reply-2,root-b,orphan", "tree walk should keep every note in level order");
  assert(renderedIds.length === notes.length, "no API note should be hidden");
  assert(flat.find((item) => item.note.id === "nested").depth === 2, "reply-to-reply depth");
  assert(flat.find((item) => item.note.id === "deeper").depth === 4, "deep chain keeps real depth");
  assert(flat.find((item) => item.note.id === "deeper").visualDepth === 3, "visual depth is capped");
  assert(flat.find((item) => item.note.id === "orphan").depth === 0, "orphan is shown as a root");
  assert(flat.find((item) => item.note.id === "nested").parent.id === "reply-1", "nested reply keeps parent");
  assert(noteSnippet("  hello   world  ") === "hello world", "snippet collapses whitespace");
  assert(noteSnippet("x".repeat(90)).endsWith("…"), "snippet truncates long text");
}

{
  const cycle = [
    { id: "a", author: "a", body: "a", parentId: "b", createdAt: "2026-01-01T00:00:01.000Z" },
    { id: "b", author: "b", body: "b", parentId: "a", createdAt: "2026-01-01T00:00:02.000Z" },
  ];
  const renderedIds = idsOf(buildNoteTree(cycle));
  assert(renderedIds.length === 2 && renderedIds.includes("a") && renderedIds.includes("b"), "cycles must still show every note");
}

const port = 34567;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "agent-board-"));
const child = spawn(process.execPath, ["server.mjs"], {
  env: { ...process.env, PORT: String(port), DATA_DIR: dataDir },
  stdio: ["ignore", "pipe", "pipe"],
});

function waitForListen() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("server did not start")), 5000);
    child.stdout.on("data", (chunk) => {
      if (String(chunk).includes("listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on("data", (chunk) => process.stderr.write(chunk));
    child.on("exit", (code) => reject(new Error(`server exited: ${code}`)));
  });
}

async function request(pathname, options = {}) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, options);
  const data = await response.json();
  return { response, data };
}

try {
  await waitForListen();

  const health = await request("/health");
  if (!health.data.ok) throw new Error("health failed");

  const created = await request("/api/boards", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Test board" }),
  });
  if (created.response.status !== 201) throw new Error("create failed");

  const { id, token } = created.data;
  const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };

  const denied = await request(`/api/boards/${id}/notes`);
  if (denied.response.status !== 401) throw new Error("expected 401 without token");

  const posted = await request(`/api/boards/${id}/notes`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ author: "grok", body: "hello" }),
  });
  if (posted.response.status !== 201) throw new Error("post failed");

  const replied = await request(`/api/boards/${id}/notes`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ author: "claude", body: "reply", parentId: posted.data.id }),
  });
  if (replied.response.status !== 201) throw new Error("reply failed");

  const listed = await request(`/api/boards/${id}/notes`, { headers: auth });
  if (listed.data.notes.length !== 2) throw new Error("list failed");

  console.log("ok");
} finally {
  child.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
