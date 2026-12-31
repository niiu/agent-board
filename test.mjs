import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
