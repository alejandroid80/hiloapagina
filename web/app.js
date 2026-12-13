const form = document.querySelector("#thread-form");
const input = document.querySelector("#post-url");
const status = document.querySelector("#status");
const thread = document.querySelector("#thread");
const themeToggle = document.querySelector("#theme-toggle");

const initialUrl = new URLSearchParams(window.location.search).get("url");
const savedTheme = localStorage.getItem("theme");
const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
setTheme(savedTheme ?? (prefersDark ? "dark" : "light"));

themeToggle.addEventListener("click", () => {
  setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

if (initialUrl) {
  input.value = initialUrl;
  void convert(initialUrl);
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("theme", theme);
  const dark = theme === "dark";
  const label = dark ? "Activar modo claro" : "Activar modo oscuro";
  themeToggle.textContent = dark ? "☀" : "☾";
  themeToggle.setAttribute("aria-label", label);
  themeToggle.title = label;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void convert(input.value);
});

async function convert(url) {
  const parsed = parseBlueskyUrl(url);
  if (!parsed) {
    showError("Introduce una URL válida de un post de Bluesky.");
    return;
  }

  status.textContent = "Cargando hilo…";
  thread.replaceChildren();
  try {
    const uri = `at://${parsed.handle}/app.bsky.feed.post/${parsed.rkey}`;
    const endpoint = new URL("https://public.api.bsky.app/xrpc/app.bsky.feed.getPostThread");
    endpoint.searchParams.set("uri", uri);
    endpoint.searchParams.set("depth", "1000");
    endpoint.searchParams.set("parentHeight", "1000");
    const response = await fetch(endpoint);
    if (!response.ok) throw new Error("No se pudo cargar el hilo.");
    const data = await response.json();
    if (!data.thread?.post) throw new Error("No se encontró ese post.");
    await renderThread(data.thread);
    status.textContent = "";
    window.history.replaceState({}, "", `${window.location.pathname}?url=${encodeURIComponent(url)}`);
  } catch (error) {
    showError(error.message);
  }
}

function parseBlueskyUrl(value) {
  try {
    const url = new URL(value.trim());
    if (!["bsky.app", "www.bsky.app", "staging.bsky.app"].includes(url.hostname)) return null;
    const match = url.pathname.match(/^\/profile\/([^/]+)\/post\/([A-Za-z0-9]+)$/);
    return match ? { handle: match[1], rkey: match[2] } : null;
  } catch {
    return null;
  }
}

async function renderThread(threadView) {
  let rootView = threadView;
  while (rootView.parent?.post) {
    rootView = rootView.parent;
  }
  const rootUri = rootView.post.uri;
  const authorDid = rootView.post.author.did;
  const posts = await loadAuthorThread(rootView.post, rootUri, authorDid);
  posts.forEach((post, index) => appendPost(post, index + 1, posts.length));

  async function loadAuthorThread(rootPost, threadRootUri, did) {
    const postsByUri = new Map([[threadRootUri, rootPost]]);
    let cursor;

    for (let page = 0; page < 20; page += 1) {
      const endpoint = new URL("https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed");
      endpoint.searchParams.set("actor", did);
      endpoint.searchParams.set("filter", "posts_with_replies");
      endpoint.searchParams.set("limit", "100");
      if (cursor) endpoint.searchParams.set("cursor", cursor);

      const response = await fetch(endpoint);
      if (!response.ok) throw new Error("No se pudo cargar todo el hilo.");
      const data = await response.json();

      for (const item of data.feed ?? []) {
        const post = item.post;
        const replyRoot = post?.record?.reply?.root?.uri;
        if (post?.uri === threadRootUri || (post?.author?.did === did && replyRoot === threadRootUri)) {
          postsByUri.set(post.uri, post);
        }
      }

      cursor = data.cursor;
      if (!cursor || data.feed?.length === 0) break;
    }

    return [...postsByUri.values()].sort(
      (left, right) => getCreatedAt(left) - getCreatedAt(right),
    );
  }

  function getCreatedAt(post) {
    return Date.parse(post?.record?.createdAt ?? "") || 0;
  }

  function appendPost(post, number, total) {
    const images = renderImages(post);
    const element = document.createElement("section");
    element.className = "post";
    element.innerHTML = `
        <div class="author">
          <strong>${escapeHtml(post.author.displayName || post.author.handle)}</strong>
          <span>@${escapeHtml(post.author.handle)}</span>
          <span class="counter">${number}/${total}</span>
        </div>
        <p>${linkify(post.record?.text || "")}</p>
        ${images}
        <a class="permalink" href="https://bsky.app/profile/${encodeURIComponent(post.author.handle)}/post/${post.uri.split("/").pop()}" target="_blank" rel="noreferrer">Ver en Bluesky</a>
      `;
    thread.append(element);
  }

  function renderImages(post) {
    const embed = post.embed;
    const images = embed?.$type === "app.bsky.embed.images#view"
      ? embed.images
      : embed?.$type === "app.bsky.embed.recordWithMedia#view"
        && embed.media?.$type === "app.bsky.embed.images#view"
        ? embed.media.images
        : [];
    if (!images?.length) return "";
    return `<div class="images">${images.map((image) => `
      <a href="${escapeHtml(image.fullsize || image.thumb)}" target="_blank" rel="noreferrer">
        <img src="${escapeHtml(image.fullsize || image.thumb)}" alt="${escapeHtml(image.alt || "")}" loading="lazy" />
      </a>
    `).join("")}</div>`;
  }
}

function linkify(text) {
  return escapeHtml(text).replace(
    /(https?:\/\/[^\s<]+)/g,
    '<a href="$1" target="_blank" rel="noreferrer">$1</a>',
  ).replace(/\n/g, "<br />");
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  }[character]));
}

function showError(message) {
  status.textContent = message;
  status.className = "status error";
}
