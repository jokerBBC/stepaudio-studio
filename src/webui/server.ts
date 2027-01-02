import Fastify, { type FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type { Studio } from "../core/studio.js";
import { asStudioError, StudioError, studioErrorPayload, studioErrorStatus } from "../core/errors.js";
import { isPathInside, pluginRoot } from "../core/fs-utils.js";
import {
  hostMatches,
  OneTimeTickets,
  originMatches,
  parseCookies,
  SESSION_COOKIE,
  SessionStore,
} from "./security.js";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

interface Range {
  start: number;
  end: number;
}

function parseRange(header: string | undefined, size: number): Range | undefined {
  if (!header) return undefined;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (!match[1] && !match[2])) throw new StudioError("INVALID_INPUT", "Range 无效。");
  let start: number;
  let end: number;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) throw new StudioError("INVALID_INPUT", "Range 无效。");
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || start > end) {
    throw new StudioError("INVALID_INPUT", "Range 超出文件范围。");
  }
  return { start, end: Math.min(end, size - 1) };
}

function errorPayload(error: unknown) {
  const normalized = asStudioError(error);
  return { error: studioErrorPayload(normalized) };
}

export interface WorkbenchAppControls {
  app: FastifyInstance;
  setExpectedPort: (port: number) => void;
  issueTicket: () => string;
  clearSessions: () => void;
}

export function createWorkbenchApp(options: {
  studio: Studio;
  port?: number;
  staticDir?: string;
}): WorkbenchAppControls {
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024, trustProxy: false });
  const tickets = new OneTimeTickets();
  const sessions = new SessionStore();
  const staticDir = path.resolve(options.staticDir ?? path.join(pluginRoot, "web", "dist"));
  let expectedPort = options.port ?? 0;

  app.addHook("onRequest", async (request, reply) => {
    if (!hostMatches(request.headers.host, expectedPort)) {
      return reply.code(403).send(errorPayload(new StudioError("INVALID_INPUT", "Host 不被允许。")));
    }
    const pathname = request.url.split("?")[0] ?? request.url;
    const isApi = pathname.startsWith("/api/");
    const isSession = pathname === "/api/session";
    if (isSession || (isApi && request.method !== "GET" && request.method !== "HEAD")) {
      if (!originMatches(request.headers.origin, expectedPort)) {
        return reply.code(403).send(errorPayload(new StudioError("INVALID_INPUT", "Origin 不被允许。")));
      }
    }
    if (isApi && !isSession) {
      const cookies = parseCookies(request.headers.cookie);
      if (!sessions.isValid(cookies[SESSION_COOKIE])) {
        return reply.code(401).send(errorPayload(new StudioError("AUTH_REQUIRED", "工作台会话无效，请重新打开工作台。")));
      }
    }
  });

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    const pathname = request.url.split("?")[0] ?? request.url;
    if (pathname.startsWith("/api/")) {
      const cacheablePreview = pathname.endsWith("/official-preview") && (reply.statusCode === 200 || reply.statusCode === 206);
      reply.header("Cache-Control", cacheablePreview ? "private, max-age=300" : "no-store");
    }
    return payload;
  });

  app.setErrorHandler((error, _request, reply) => {
    const normalized = asStudioError(error);
    const fallbackStatus =
      typeof (error as { statusCode?: unknown }).statusCode === "number"
        ? ((error as { statusCode: number }).statusCode >= 400 &&
          (error as { statusCode: number }).statusCode < 500
          ? (error as { statusCode: number }).statusCode
          : 500)
        : 500;
    const status =
      normalized.status ??
      (normalized.code === "INTERNAL" ? fallbackStatus : studioErrorStatus(normalized));
    reply.code(status).send(errorPayload(normalized));
  });

  app.setNotFoundHandler((request, reply) =>
    reply.code(404).send(errorPayload(new StudioError("ARTIFACT_NOT_FOUND", "未找到请求的资源。"))),
  );

  app.post("/api/session", async (request, reply) => {
    const body = request.body as { token?: unknown } | undefined;
    if (typeof body?.token !== "string" || !tickets.redeem(body.token)) {
      return reply.code(401).send(errorPayload(new StudioError("AUTH_REQUIRED", "一次性票据无效或已过期。")));
    }
    const sessionId = sessions.create();
    reply.header(
      "set-cookie",
      `${SESSION_COOKIE}=${sessionId}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`,
    );
    return reply.send({ ok: true });
  });

  app.get("/api/status", async () => ({
    auth: options.studio.authSnapshot(),
    config: await options.studio.publicConfig(),
  }));

  app.get("/api/voices", async (request) => {
    const query = request.query as { query?: unknown };
    return { voices: options.studio.listVoices({ ...(typeof query.query === "string" ? { query: query.query } : {}) }) };
  });

  app.get("/api/voices/:id/official-preview", async (request, reply) => {
    const { id } = request.params as { id: string };
    const controller = new AbortController();
    const abort = () => {
      if (!controller.signal.aborted) controller.abort(new Error("client disconnected"));
    };
    const onClose = () => {
      if (!reply.raw.writableEnded) abort();
    };
    request.raw.on("aborted", abort);
    reply.raw.on("close", onClose);
    let preview: { bytes: Buffer; mimeType: string };
    try {
      preview = await options.studio.officialVoicePreview(id, controller.signal);
    } finally {
      request.raw.off("aborted", abort);
      reply.raw.off("close", onClose);
    }
    let range: Range | undefined;
    try {
      range = parseRange(request.headers.range, preview.bytes.length);
    } catch {
      return reply.code(416).header("Content-Range", `bytes */${preview.bytes.length}`).send();
    }
    reply.header("Accept-Ranges", "bytes");
    reply.header("Content-Type", preview.mimeType);
    reply.header("Content-Length", range ? range.end - range.start + 1 : preview.bytes.length);
    if (range) reply.header("Content-Range", `bytes ${range.start}-${range.end}/${preview.bytes.length}`);
    reply.code(range ? 206 : 200);
    return reply.send(range ? preview.bytes.subarray(range.start, range.end + 1) : preview.bytes);
  });

  app.get("/api/voices/:id/preview", async (request, reply) => {
    const { id } = request.params as { id: string };
    const preview = await options.studio.voicePreview(id);
    const info = await stat(preview.path);
    let range: Range | undefined;
    try {
      range = parseRange(request.headers.range, info.size);
    } catch {
      return reply.code(416).header("Content-Range", `bytes */${info.size}`).send();
    }
    reply.header("Accept-Ranges", "bytes");
    reply.header("Content-Type", preview.mimeType);
    reply.header("Content-Length", range ? range.end - range.start + 1 : info.size);
    if (range) reply.header("Content-Range", `bytes ${range.start}-${range.end}/${info.size}`);
    reply.code(range ? 206 : 200);
    const stream = createReadStream(preview.path, range ? { start: range.start, end: range.end } : undefined);
    stream.on("error", () => reply.raw.destroy());
    return reply.send(stream);
  });

  app.post(
    "/api/voices/clone/preview",
    { bodyLimit: 180 * 1024 * 1024 },
    async (request) => {
      const result = await options.studio.cloneVoicePreviewWeb(request.body);
      return { voice: options.studio.toPublicCustomVoice(result.voice), fileId: result.fileId };
    },
  );

  app.post("/api/voices/clone/create", async (request) =>
    options.studio.toPublicCustomVoice(await options.studio.cloneVoiceCreate(request.body)));

  app.post("/api/voices/design/preview", async (request) =>
    options.studio.toPublicCustomVoice(await options.studio.designVoicePreview(request.body)));

  app.post("/api/voices/:id/test", async (request) => {
    const { id } = request.params as { id: string };
    return options.studio.toPublicCustomVoice(await options.studio.testCustomVoice({ ...(request.body as object), voice_id: id }));
  });

  app.delete("/api/voices/:id", async (request) => {
    const { id } = request.params as { id: string };
    const query = request.query as { draft?: unknown };
    await options.studio.deleteCustomVoice(id, { draftOnly: query.draft === "1" });
    return { deleted: true };
  });

  app.post("/api/tts", async (request) => {
    const results = await options.studio.synthesize(request.body);
    return {
      model: "stepaudio-3-tts",
      route: options.studio.authSnapshot().route,
      artifacts: results.map((result) => result.artifact),
      warnings: [...new Set(results.flatMap((result) => result.warnings))],
    };
  });

  app.post("/api/tts/stream", async (request, reply) => {
    const controller = new AbortController();
    let closed = false;
    let rejectPendingWrite: ((error: Error) => void) | undefined;
    const abort = () => {
      if (!controller.signal.aborted) controller.abort(new Error("client disconnected"));
      rejectPendingWrite?.(new Error("stream closed"));
    };
    const onClose = () => {
      if (!reply.raw.writableEnded) abort();
    };
    request.raw.on("aborted", abort);
    reply.raw.on("close", onClose);
    reply.hijack();
    const write = async (event: Record<string, unknown>) => {
      if (closed || reply.raw.destroyed) throw new Error("stream closed");
      await new Promise<void>((resolve, reject) => {
        rejectPendingWrite = reject;
        reply.raw.write(`data: ${JSON.stringify(event)}\n\n`, (error) => {
          if (rejectPendingWrite === reject) rejectPendingWrite = undefined;
          if (error) reject(error);
          else resolve();
        });
      });
    };
    try {
      reply.raw.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-store",
        connection: "keep-alive",
        "x-accel-buffering": "no",
        "x-content-type-options": "nosniff",
        "x-frame-options": "DENY",
        "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      });
      const results = await options.studio.synthesize(request.body, controller.signal, {
        onAudio: async (chunk, candidateIndex, sequence) => {
          await write({
            type: "audio",
            candidate_index: candidateIndex,
            sequence,
            audio: Buffer.from(chunk).toString("base64"),
          });
        },
        onSubtitle: async (subtitle, candidateIndex) => {
          await write({ type: "subtitle", candidate_index: candidateIndex, subtitle });
        },
      });
      const artifacts = results.map((result) => result.artifact);
      const warnings = [...new Set(results.flatMap((result) => result.warnings))];
      await write({ type: "complete", artifacts, warnings });
    } catch (error) {
      if (!closed && !reply.raw.destroyed) {
        await write({ type: "error", error: studioErrorPayload(asStudioError(error)) }).catch(() => undefined);
      }
    } finally {
      closed = true;
      controller.abort();
      rejectPendingWrite?.(new Error("stream closed"));
      rejectPendingWrite = undefined;
      request.raw.removeListener("aborted", abort);
      reply.raw.removeListener("close", onClose);
      if (!reply.raw.destroyed) reply.raw.end();
    }
    return reply;
  });

  app.post("/api/gen", async (request) => {
    const result = await options.studio.generateGen(request.body);
    return {
      model: "stepaudio-3-gen",
      route: options.studio.authSnapshot().route,
      artifact: result.artifact,
      warnings: result.warnings,
    };
  });

  app.post("/api/music/submit", async (request) => {
    const result = await options.studio.submitMusic(request.body);
    return { ...result, job: options.studio.toPublicMusicJob(result.job) };
  });

  app.post("/api/music/query", async (request) => {
    const result = await options.studio.queryMusic(request.body);
    return { ...result, job: options.studio.toPublicMusicJob(result.job) };
  });

  app.get("/api/music/jobs", async () => ({ jobs: options.studio.listMusicJobs() }));

  app.post(
    "/api/asr/transcribe",
    { bodyLimit: 140 * 1024 * 1024 },
    async (request) => options.studio.transcribeWeb(request.body),
  );

  app.get("/api/transcripts", async () => ({ transcripts: options.studio.listTranscripts() }));

  app.get("/api/artifacts", async () => ({ artifacts: await options.studio.listArtifacts() }));

  app.get("/api/artifacts/:id/audio", async (request, reply) => {
    const { id } = request.params as { id: string };
    const artifact = await options.studio.getArtifact(id);
    const filePath = await realpath(artifact.path);
    const outputDir = await realpath(options.studio.config.get().outputDir);
    if (!isPathInside(outputDir, filePath)) throw new StudioError("PATH_NOT_ALLOWED", "音频路径无效。");
    const info = await stat(filePath);
    if (!info.isFile()) throw new StudioError("ARTIFACT_NOT_FOUND", "音频文件不存在。");
    let range: Range | undefined;
    try {
      range = parseRange(request.headers.range, info.size);
    } catch {
      return reply.code(416).header("Content-Range", `bytes */${info.size}`).send();
    }
    reply.header("Accept-Ranges", "bytes");
    reply.header("Content-Type", artifact.mimeType);
    reply.header("Content-Length", range ? range.end - range.start + 1 : info.size);
    if (range) reply.header("Content-Range", `bytes ${range.start}-${range.end}/${info.size}`);
    reply.code(range ? 206 : 200);
    const stream = createReadStream(filePath, range ? { start: range.start, end: range.end } : undefined);
    stream.on("error", () => reply.raw.destroy());
    return reply.send(stream);
  });

  app.get("/api/artifacts/:id/download", async (request, reply) => {
    const { id } = request.params as { id: string };
    const artifact = await options.studio.getArtifact(id);
    const filePath = await realpath(artifact.path);
    const outputDir = await realpath(options.studio.config.get().outputDir);
    if (!isPathInside(outputDir, filePath)) throw new StudioError("PATH_NOT_ALLOWED", "音频路径无效。");
    const info = await stat(filePath);
    if (!info.isFile()) throw new StudioError("ARTIFACT_NOT_FOUND", "音频文件不存在。");
    const filename = path.basename(filePath);
    reply.header("Content-Type", artifact.mimeType);
    reply.header("Content-Length", info.size);
    reply.header("Content-Disposition", `attachment; filename="artifact"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    const stream = createReadStream(filePath);
    stream.on("error", () => reply.raw.destroy());
    return reply.send(stream);
  });

  app.delete("/api/artifacts/:id", async (request) => {
    const { id } = request.params as { id: string };
    await options.studio.deleteArtifact(id);
    return { deleted: true };
  });

  app.get("/api/settings", async () => options.studio.publicConfig());

  app.put("/api/settings", async (request) => options.studio.updateSettings(request.body));

  app.get("*", async (request, reply) => {
    const pathname = request.url.split("?")[0] ?? request.url;
    if (pathname.startsWith("/api/")) return reply.code(404).send();
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return reply.code(400).send();
    }
    const relative = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
    const target = path.resolve(staticDir, relative);
    if (!isPathInside(staticDir, target)) return reply.code(403).send();
    try {
      const data = await readFile(target);
      const extension = path.extname(target).toLowerCase();
      reply.header("Content-Type", MIME_TYPES[extension] ?? "application/octet-stream");
      reply.header("Cache-Control", extension === ".html" ? "no-cache" : "public, max-age=31536000, immutable");
      return reply.send(data);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return reply.code(404).send();
      throw error;
    }
  });

  return {
    app,
    setExpectedPort: (port) => {
      expectedPort = port;
    },
    issueTicket: () => tickets.issue(),
    clearSessions: () => sessions.clear(),
  };
}

export interface WorkbenchServerOptions {
  studio: Studio;
  host?: string;
  port?: number;
  staticDir?: string;
}

export class WorkbenchServer {
  readonly #controls: WorkbenchAppControls;
  readonly #port: number;
  #started = false;
  endpoint = "";

  constructor(options: WorkbenchServerOptions) {
    if (options.host && options.host !== "127.0.0.1") {
      throw new StudioError("INVALID_CONFIG", "工作台只允许监听 127.0.0.1。");
    }
    this.#port = options.port ?? 0;
    if (!Number.isInteger(this.#port) || this.#port < 0 || this.#port > 65535) {
      throw new StudioError("INVALID_CONFIG", "工作台端口无效。");
    }
    this.#controls = createWorkbenchApp({
      studio: options.studio,
      port: this.#port,
      ...(options.staticDir ? { staticDir: options.staticDir } : {}),
    });
  }

  async start(): Promise<void> {
    if (this.#started) return;
    const address = await this.#controls.app.listen({ host: "127.0.0.1", port: this.#port });
    const actualPort = this.#controls.app.server.address();
    if (!actualPort || typeof actualPort === "string") throw new StudioError("INTERNAL", "工作台地址无效。");
    this.#controls.setExpectedPort(actualPort.port);
    this.endpoint = address.replace(/\/$/, "");
    this.#started = true;
  }

  openUrl(): string {
    if (!this.#started) throw new StudioError("INTERNAL", "工作台尚未启动。");
    return `${this.endpoint}/#token=${this.#controls.issueTicket()}`;
  }

  async stop(): Promise<void> {
    this.#controls.clearSessions();
    if (this.#started) await this.#controls.app.close();
    this.#started = false;
    this.endpoint = "";
  }
}
