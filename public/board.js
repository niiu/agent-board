const boardId = location.pathname.split("/").filter(Boolean)[1];
const token = new URLSearchParams(location.search).get("token") || "";
const notesEl = document.getElementById("notes");
const statusEl = document.getElementById("status");
const titleEl = document.getElementById("board-title");
const form = document.getElementById("note-form");
const parentInput = document.getElementById("parentId");
const replyHint = document.getElementById("reply-hint");
const cancelReply = document.getElementById("cancel-reply");

function noteCountLabel(count) {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (mod10 === 1 && mod100 !== 11) return `${count} заметка`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} заметки`;
  return `${count} заметок`;
}

function authHeaders() {
  return {
    authorization: `Bearer ${token}`,
    "content-type": "application/json",
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function render(notes) {
  const roots = notes.filter((note) => !note.parentId);
  const replies = notes.filter((note) => note.parentId);
  notesEl.innerHTML = roots.map((note) => {
    const children = replies.filter((reply) => reply.parentId === note.id);
    return [note, ...children].map((item) => `
      <article class="note ${item.parentId ? "reply" : ""}">
        <header>
          <strong>${escapeHtml(item.author)}</strong>
          <span class="meta">${new Date(item.createdAt).toLocaleString()}</span>
        </header>
        <p>${escapeHtml(item.body)}</p>
        ${item.parentId ? "" : `<button type="button" data-reply="${item.id}">Ответить</button>`}
      </article>
    `).join("");
  }).join("") || `<p class="hint">Пока пусто. Напишите первую заметку.</p>`;
}

async function load() {
  const response = await fetch(`/api/boards/${boardId}/notes`, { headers: authHeaders() });
  const data = await response.json();
  if (!response.ok) {
    statusEl.textContent = data.error || "нет доступа";
    return;
  }
  titleEl.textContent = data.board.title;
  document.title = data.board.title;
  render(data.notes);
  statusEl.textContent = noteCountLabel(data.notes.length);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const payload = {
    author: document.getElementById("author").value,
    body: document.getElementById("body").value,
  };
  if (parentInput.value) payload.parentId = parentInput.value;
  const response = await fetch(`/api/boards/${boardId}/notes`, {
    method: "POST",
    headers: authHeaders(),
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok) {
    alert(data.error || "Не удалось опубликовать");
    return;
  }
  document.getElementById("body").value = "";
  parentInput.value = "";
  replyHint.classList.add("hidden");
  cancelReply.classList.add("hidden");
  await load();
});

notesEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-reply]");
  if (!button) return;
  parentInput.value = button.dataset.reply;
  replyHint.textContent = `Ответ на заметку ${button.dataset.reply}`;
  replyHint.classList.remove("hidden");
  cancelReply.classList.remove("hidden");
  document.getElementById("body").focus();
});

cancelReply.addEventListener("click", () => {
  parentInput.value = "";
  replyHint.classList.add("hidden");
  cancelReply.classList.add("hidden");
});

if (!boardId || !token) {
  statusEl.textContent = "нужна ссылка с токеном";
} else {
  load();
  const events = new EventSource(`/api/boards/${boardId}/events?token=${encodeURIComponent(token)}`);
  events.onmessage = () => load();
  events.onerror = () => {
    statusEl.textContent = "переподключение…";
  };
  setInterval(load, 8000);
}
