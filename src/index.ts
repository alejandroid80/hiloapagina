import {
  AppBskyFeedDefs,
  AppBskyNotificationListNotifications,
  AtUri,
  AtpAgent,
  RichText,
} from "@atproto/api";
import "dotenv/config";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

const identifier = requiredEnv("BLUESKY_IDENTIFIER");
const password = requiredEnv("BLUESKY_APP_PASSWORD");
const pollIntervalMs = positiveIntegerEnv("POLL_INTERVAL_MS", 30_000);
const stateFile = process.env.STATE_FILE ?? "./data/state.json";
const port = positiveIntegerEnv("PORT", 3000);
const thread2PageUrl =
  process.env.THREAD_VIEWER_URL ?? `http://localhost:${port}/thread2page`;
const webDirectory = fileURLToPath(new URL("../web/", import.meta.url));

type State = {
  processedNotificationUris: string[];
};

const agent = new AtpAgent({ service: "https://bsky.social" });
let state = await loadState();

await agent.login({ identifier, password });
console.log(`Bot conectado como @${agent.session?.handle ?? identifier}`);
const botDid = agent.session?.did;
startWebServer();

await processMentions();
setInterval(() => {
  void processMentions().catch((error: unknown) => {
    console.error("Error procesando menciones:", error);
  });
}, pollIntervalMs);

async function processMentions(): Promise<void> {
  const response = await agent.listNotifications({ limit: 50 });
  const mentions = response.data.notifications
    .filter((notification) => notification.reason === "mention")
    .filter((notification) => notification.author.did !== botDid)
    .filter((notification) => !state.processedNotificationUris.includes(notification.uri))
    .reverse();

  for (const notification of mentions) {
    try {
      await replyToMention(notification);
      state = {
        processedNotificationUris: [
          ...state.processedNotificationUris,
          notification.uri,
        ].slice(-1000),
      };
      await saveState(state);
    } catch (error: unknown) {
      console.error(`No se pudo responder a ${notification.uri}:`, error);
    }
  }

  if (mentions.length > 0) {
    await agent.updateSeenNotifications();
  }
}

async function replyToMention(
  notification: AppBskyNotificationListNotifications.Notification,
): Promise<void> {
  const mention = await agent.getPostThread({
    uri: notification.uri,
    depth: 100,
    parentHeight: 100,
  });

  if (!AppBskyFeedDefs.isThreadViewPost(mention.data.thread)) {
    throw new Error("La mención no corresponde a un post accesible");
  }

  const mentionedPost = mention.data.thread.post;
  const postUrl = toPostUrl(mentionedPost);
  const link = `${thread2PageUrl}?url=${encodeURIComponent(postUrl)}`;
  const replyText = `Aquí tienes el hilo convertido en una página legible:\n${link}`;
  const root = findRoot(mention.data.thread);
  const richText = new RichText({ text: replyText });
  await richText.detectFacets(agent);

  await agent.post({
    text: richText.text,
    facets: richText.facets,
    reply: {
      root: {
        uri: root.post.uri,
        cid: root.post.cid,
      },
      parent: {
        uri: mentionedPost.uri,
        cid: mentionedPost.cid,
      },
    },
  });

  console.log(`Respondido a @${notification.author.handle}: ${link}`);
}

function findRoot(
  thread: AppBskyFeedDefs.ThreadViewPost,
): AppBskyFeedDefs.ThreadViewPost {
  let current = thread;
  while (current.parent && AppBskyFeedDefs.isThreadViewPost(current.parent)) {
    current = current.parent;
  }
  return current;
}

function toPostUrl(post: AppBskyFeedDefs.PostView): string {
  const atUri = new AtUri(post.uri);
  const rkey = atUri.rkey;
  return `https://bsky.app/profile/${encodeURIComponent(post.author.handle)}/post/${rkey}`;
}

async function loadState(): Promise<State> {
  try {
    const contents = await readFile(stateFile, "utf8");
    const parsed: unknown = JSON.parse(contents);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "processedNotificationUris" in parsed &&
      Array.isArray(parsed.processedNotificationUris) &&
      parsed.processedNotificationUris.every(
        (value) => typeof value === "string",
      )
    ) {
      return {
        processedNotificationUris: parsed.processedNotificationUris,
      };
    }
  } catch (error: unknown) {
    if (!isFileNotFound(error)) {
      throw error;
    }
  }
  return { processedNotificationUris: [] };
}

async function saveState(nextState: State): Promise<void> {
  await mkdir(dirname(stateFile), { recursive: true });
  await writeFile(stateFile, `${JSON.stringify(nextState, null, 2)}\n`);
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}`);
  }
  return value;
}

function positiveIntegerEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} debe ser un entero positivo`);
  }
  return value;
}

function isFileNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function startWebServer(): void {
  const server = createServer(async (request, response) => {
    const requestPath = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "localhost"}`,
    ).pathname;
    const fileName = requestPath === "/thread2page" ? "index.html" : requestPath;
    const filePath = fileName === "index.html"
      ? `${webDirectory}index.html`
      : `${webDirectory}${fileName.replace(/^\/+/, "")}`;

    try {
      const fileStats = await stat(filePath);
      if (!fileStats.isFile()) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }

      const contentType = filePath.endsWith(".css")
        ? "text/css; charset=utf-8"
        : filePath.endsWith(".js")
          ? "text/javascript; charset=utf-8"
          : "text/html; charset=utf-8";
      response.writeHead(200, { "Content-Type": contentType });
      createReadStream(filePath).pipe(response);
    } catch (error: unknown) {
      if (isFileNotFound(error)) {
        response.writeHead(404);
        response.end("Not found");
        return;
      }
      response.writeHead(500);
      response.end("Internal server error");
    }
  });

  server.listen(port, () => {
    console.log(`Visor de hilos disponible en http://localhost:${port}/thread2page`);
  });
}
