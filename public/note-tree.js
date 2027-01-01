export const MAX_VISUAL_DEPTH = 3;

export function compareNotes(a, b) {
  const byTime = String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
  if (byTime !== 0) return byTime;
  return String(a.id || "").localeCompare(String(b.id || ""));
}

export function noteSnippet(body, max = 80) {
  const text = String(body ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1))}…`;
}

function childrenMap(notes, byId) {
  const children = new Map();
  for (const note of notes) {
    const parentId = note.parentId;
    if (!parentId || !byId.has(parentId) || parentId === note.id) continue;
    if (!children.has(parentId)) children.set(parentId, []);
    children.get(parentId).push(note);
  }
  return children;
}

function reachableIds(roots, children) {
  const seen = new Set();
  const stack = [...roots];
  while (stack.length) {
    const note = stack.pop();
    if (!note || seen.has(note.id)) continue;
    seen.add(note.id);
    for (const child of children.get(note.id) || []) stack.push(child);
  }
  return seen;
}

function detachFromParent(note, children) {
  const parentId = note.parentId;
  if (!parentId || !children.has(parentId)) return;
  children.set(
    parentId,
    children.get(parentId).filter((child) => child.id !== note.id),
  );
}

export function buildNoteTree(notes) {
  const list = Array.isArray(notes) ? notes.filter((note) => note && note.id) : [];
  const byId = new Map(list.map((note) => [note.id, note]));
  const children = childrenMap(list, byId);
  const roots = [];

  for (const note of list) {
    const parentId = note.parentId;
    if (!parentId || !byId.has(parentId) || parentId === note.id) roots.push(note);
  }

  let seen = reachableIds(roots, children);
  while (seen.size < list.length) {
    const hidden = list.filter((note) => !seen.has(note.id)).sort(compareNotes);
    const promoted = hidden.find((note) => {
      const parentId = note.parentId;
      return !parentId || !byId.has(parentId) || seen.has(parentId);
    }) || hidden[0];
    detachFromParent(promoted, children);
    roots.push(promoted);
    seen = reachableIds(roots, children);
  }

  function attach(note) {
    const nested = [...(children.get(note.id) || [])].sort(compareNotes).map(attach);
    return { ...note, children: nested };
  }

  return [...roots].sort(compareNotes).map(attach);
}

export function flattenNoteTree(tree, depth = 0, parent = null, out = []) {
  for (const node of tree || []) {
    const { children, ...note } = node;
    out.push({
      note,
      depth,
      visualDepth: Math.min(depth, MAX_VISUAL_DEPTH),
      parent,
    });
    flattenNoteTree(children, depth + 1, note, out);
  }
  return out;
}
