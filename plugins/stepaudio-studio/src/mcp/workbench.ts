import type { Studio } from "../core/studio.js";
import type { WorkbenchServer } from "../webui/server.js";
import type { WorkbenchStatus } from "../shared/types.js";

export class WorkbenchManager {
  readonly #studio: Studio;
  #server: WorkbenchServer | null = null;
  #starting: Promise<WorkbenchServer> | null = null;

  constructor(studio: Studio) {
    this.#studio = studio;
  }

  async open(): Promise<{ url: string; auth: WorkbenchStatus["auth"]; warning: string }> {
    const server = await this.#ensureStarted();
    return {
      url: server.openUrl(),
      auth: this.#studio.authSnapshot(),
      warning: "该 URL 含一次性票据，请勿分享；打开后票据会从浏览器地址栏清除。",
    };
  }

  status(): WorkbenchStatus {
    return {
      running: this.#server !== null,
      ...(this.#server ? { url: this.#server.endpoint } : {}),
      auth: this.#studio.authSnapshot(),
    };
  }

  async stop(): Promise<{ stopped: boolean; running: boolean }> {
    const starting = this.#starting;
    if (starting) await starting.catch(() => undefined);
    const server = this.#server;
    this.#server = null;
    this.#starting = null;
    if (server) await server.stop();
    return { stopped: server !== null, running: false };
  }

  async #ensureStarted(): Promise<WorkbenchServer> {
    if (this.#server) return this.#server;
    if (this.#starting) return this.#starting;
    this.#starting = (async () => {
      const { WorkbenchServer } = await import("../webui/server.js");
      const server = new WorkbenchServer({ studio: this.#studio });
      await server.start();
      this.#server = server;
      return server;
    })();
    try {
      return await this.#starting;
    } finally {
      this.#starting = null;
    }
  }
}
