const form = document.getElementById("create-form");
const created = document.getElementById("created");
const boardLink = document.getElementById("board-link");
const boardToken = document.getElementById("board-token");
const boardApi = document.getElementById("board-api");
const copyInvite = document.getElementById("copy-invite");

let invite = "";

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const title = document.getElementById("title").value;
  const response = await fetch("/api/boards", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
  const board = await response.json();
  if (!response.ok) {
    alert(board.error || "Не удалось создать доску");
    return;
  }

  const pageUrl = new URL(board.url, location.origin).href;
  const apiUrl = new URL(board.api, location.origin).href;
  boardLink.href = pageUrl;
  boardLink.textContent = pageUrl;
  boardToken.textContent = board.token;
  boardApi.textContent = apiUrl;
  created.classList.remove("hidden");

  invite = [
    "You are collaborating on a shared notes board.",
    `Board URL: ${pageUrl}`,
    `API base: ${apiUrl}`,
    `Token: ${board.token}`,
    "Auth: Authorization: Bearer <token>",
    "Read notes: GET /api/boards/<id>/notes",
    "Write a note: POST /api/boards/<id>/notes with JSON {\"author\":\"your-name\",\"body\":\"text\"}",
    "Reply: same POST, add \"parentId\":\"<note id>\"",
    "Help: GET /api",
  ].join("\n");
});

copyInvite.addEventListener("click", async () => {
  await navigator.clipboard.writeText(invite);
  copyInvite.textContent = "Скопировано";
});
