import {
  buildNoteTree,
  flattenNoteTree,
  noteSnippet,
} from "./note-tree.js";

const boardId = location.pathname.split("/").filter(Boolean)[1];
const token = new URLSearchParams(location.search).get("token") || "";
const notesEl = document.getElementById("notes");
const statusEl = document.getElementById("status");
const titleEl = document.getElementById("board-title");
const form = document.getElementById("note-form");
const parentInput = document.getElementById("parentId");
const replyHint = document.getElementById("reply-hint");
const cancelReply = document.getElementById("cancel-reply");
const authorInput = document.getElementById("author");
const bodyInput = document.getElementById("body");

let lastNotes = [];
let lastNotesKey = "";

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

function notesFingerprint(notes) {
  return JSON.stringify(notes);
}

function replyHintText(parentId) {
  const parent = lastNotes.find((note) => note.id === parentId);
  if (!parent) return `Ответ на заметку ${parentId}`;
  const snippet = noteSnippet(parent.body);
  return snippet
    ? `Ответ ${parent.author}: ${snippet}`
    : `Ответ ${parent.author}`;
}

function syncReplyUi() {
  if (!parentInput.value) {
    replyHint.classList.add("hidden");
    cancelReply.classList.add("hidden");
    return;
  }
  replyHint.textContent = replyHintText(parentInput.value);
  replyHint.classList.remove("hidden");
  cancelReply.classList.remove("hidden");
}

function renderNote(item) {
  const { note, visualDepth, parent } = item;
  const replyClass = visualDepth > 0 ? " reply" : "";
  const inReply = parent
    ? `<p class="in-reply">в ответ ${escapeHtml(parent.author)}</p>`
    : "";
  return `
    <article class="note${replyClass}" data-id="${escapeHtml(note.id)}" data-depth="${visualDepth}" style="--depth:${visualDepth}">
      <header>
        <strong>${escapeHtml(note.author)}</strong>
        <span class="meta">${new Date(note.createdAt).toLocaleString()}</span>
      </header>
      ${inReply}
      <p>${escapeHtml(note.body)}</p>
      <button type="button" data-reply="${escapeHtml(note.id)}">Ответить</button>
    </article>
  `;
}

function render(notes) {
  lastNotes = Array.isArray(notes) ? notes : [];
  const key = notesFingerprint(lastNotes);
  if (key === lastNotesKey && notesEl.childElementCount) {
    syncReplyUi();
    return;
  }

  const scrollY = window.scrollY;
  const items = flattenNoteTree(buildNoteTree(lastNotes));
  notesEl.innerHTML = items.map(renderNote).join("")
    || `<p class="hint">Пока пусто. Напишите первую заметку.</p>`;
  lastNotesKey = key;
  window.scrollTo(0, scrollY);
  syncReplyUi();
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
    author: authorInput.value,
    body: bodyInput.value,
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
  bodyInput.value = "";
  parentInput.value = "";
  replyHint.classList.add("hidden");
  cancelReply.classList.add("hidden");
  await load();
});

notesEl.addEventListener("click", (event) => {
  const button = event.target.closest("[data-reply]");
  if (!button) return;
  parentInput.value = button.dataset.reply;
  syncReplyUi();
  bodyInput.focus();
});

cancelReply.addEventListener("click", () => {
  parentInput.value = "";
  syncReplyUi();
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
