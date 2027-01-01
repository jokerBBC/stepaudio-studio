import type { AuthSnapshot, PublicConfig, ResolvedRegion } from "../../src/shared/types.js";

export interface SettingsFormValues {
  route: PublicConfig["route"];
  region: PublicConfig["region"];
  outputDir: string;
  voice: string;
  responseFormat: PublicConfig["defaults"]["responseFormat"];
  sampleRate: number;
}

export function preservesConfiguredBaseUrl(
  config: PublicConfig,
  values: Pick<SettingsFormValues, "route" | "region">,
): boolean {
  return values.route === config.route && values.region === config.region;
}

export function effectiveSettingsRegion(
  config: PublicConfig,
  auth: AuthSnapshot,
  values: Pick<SettingsFormValues, "route" | "region">,
): ResolvedRegion {
  if (values.region !== "auto") return values.region;
  if (!preservesConfiguredBaseUrl(config, values) && config.baseUrl && auth.regionSource === "config") {
    return "domestic";
  }
  return auth.region;
}

export function buildSettingsPayload(config: PublicConfig, values: SettingsFormValues): Record<string, unknown> {
  return {
    auth_mode: config.authMode,
    route: values.route,
    region: values.region,
    base_url: preservesConfiguredBaseUrl(config, values) ? config.baseUrl ?? null : null,
    output_dir: values.outputDir.trim(),
    defaults: {
      voice: values.voice.trim(),
      response_format: values.responseFormat,
      sample_rate: values.sampleRate,
    },
  };
}
