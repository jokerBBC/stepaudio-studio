import { randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "stepaudio_session";

export class OneTimeTickets {
  readonly #tickets = new Map<string, number>();

  issue(ttlMs = 120_000): string {
    const token = randomBytes(32).toString("base64url");
    const now = Date.now();
    for (const [stored, expires] of this.#tickets) {
      if (expires <= now) this.#tickets.delete(stored);
    }
    this.#tickets.set(token, now + ttlMs);
    return token;
  }

  redeem(token: string): boolean {
    const expires = this.#tickets.get(token);
    if (expires === undefined) return false;
    this.#tickets.delete(token);
    return expires > Date.now();
  }
}

export class SessionStore {
  readonly #sessions = new Map<string, number>();

  create(ttlMs = 8 * 60 * 60 * 1000): string {
    const id = randomBytes(32).toString("base64url");
    const now = Date.now();
    for (const [stored, expires] of this.#sessions) {
      if (expires <= now) this.#sessions.delete(stored);
    }
    this.#sessions.set(id, now + ttlMs);
    return id;
  }

  isValid(id: string | undefined): boolean {
    if (!id) return false;
    const expires = this.#sessions.get(id);
    if (expires === undefined) return false;
    if (expires <= Date.now()) {
      this.#sessions.delete(id);
      return false;
    }
    return true;
  }

  clear(): void {
    this.#sessions.clear();
  }
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!name || !value) continue;
    try {
      cookies[name] = decodeURIComponent(value);
    } catch {
      // Ignore malformed cookie values instead of failing the whole request.
    }
  }
  return cookies;
}

export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function hostMatches(host: string | undefined, port: number): boolean {
  return typeof host === "string" && safeEqual(host.toLowerCase(), `127.0.0.1:${port}`);
}

export function originMatches(origin: string | undefined, port: number): boolean {
  return typeof origin === "string" && safeEqual(origin, `http://127.0.0.1:${port}`);
}
