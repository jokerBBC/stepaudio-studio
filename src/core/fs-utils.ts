import { randomUUID } from "node:crypto";
import { access, mkdir, open, realpath, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { StudioError } from "./errors.js";
import type { ResolvedRegion, Route } from "../shared/types.js";

export const pluginRoot = path.resolve(fileURLToPath(new URL("../../", import.meta.url)));

export function isPathInside(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return (
    relative === "" ||
    (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

export function pathsOverlap(left: string, right: string): boolean {
  return isPathInside(left, right) || isPathInside(right, left);
}

export function assertOutsidePlugin(target: string): void {
  if (pathsOverlap(pluginRoot, target)) {
    throw new StudioError("PATH_NOT_ALLOWED", "禁止写入 StepAudio Studio 插件包目录。");
  }
}

export async function atomicWriteFile(
  target: string,
  data: Uint8Array | string,
  mode?: number,
): Promise<void> {
  const directory = path.dirname(target);
  await mkdir(directory, { recursive: true });
  const temporary = path.join(directory, `.${path.basename(target)}.${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", mode);
  try {
    await handle.writeFile(data);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  await handle.close();
  try {
    await rename(temporary, target);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

export async function atomicWriteJson(
  target: string,
  value: unknown,
  mode?: number,
): Promise<void> {
  await atomicWriteFile(target, `${JSON.stringify(value, null, 2)}\n`, mode);
}

export async function ensureSafeDirectory(directory: string): Promise<string> {
  const resolved = path.resolve(directory);
  assertOutsidePlugin(resolved);
  await mkdir(resolved, { recursive: true });
  const canonical = await realpath(resolved);
  assertOutsidePlugin(canonical);
  return canonical;
}

export async function quarantineInvalidFile(filePath: string): Promise<void> {
  const backup = `${filePath}.corrupt-${Date.now()}-${randomUUID()}`;
  await rename(filePath, backup).catch(() => undefined);
}

export async function findExistingAncestor(directory: string): Promise<string> {
  let current = path.resolve(directory);
  while (true) {
    try {
      await access(current);
      return current;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const parent = path.dirname(current);
      if (parent === current) return current;
      current = parent;
    }
  }
}

export function normalizeBaseUrl(
  value: string | undefined,
  route: Route,
  region: ResolvedRegion,
): string {
  if (!value) {
    const origin = region === "overseas" ? "https://api.stepfun.ai" : "https://api.stepfun.com";
    return route === "step_plan"
      ? `${origin}/step_plan/v1`
      : `${origin}/v1`;
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new StudioError("INVALID_CONFIG", "Base URL 格式无效。");
  }
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname);
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
    throw new StudioError("INVALID_CONFIG", "Base URL 必须使用 HTTPS；仅回环 Mock 地址允许 HTTP。");
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new StudioError("INVALID_CONFIG", "Base URL 不得包含凭据、查询参数或 fragment。");
  }

  const pathname = parsed.pathname.replace(/\/+$/, "");
  const expectedSuffix = route === "step_plan" ? "/step_plan/v1" : "/v1";
  if (!pathname.endsWith(expectedSuffix)) {
    throw new StudioError(
      "INVALID_CONFIG",
      route === "step_plan"
        ? "Step Plan Base URL 必须以 /step_plan/v1 结尾。"
        : "按量付费 Base URL 必须以 /v1 结尾，且不能使用 Step Plan 路径。",
    );
  }
  if (route === "pay_as_you_go" && pathname.endsWith("/step_plan/v1")) {
    throw new StudioError("INVALID_CONFIG", "按量付费渠道不能使用 /step_plan/v1 路径。");
  }
  return `${parsed.origin}${pathname}`;
}
