import voiceData from "../../data/voices.json" with { type: "json" };
import type { Voice } from "../shared/types.js";

export class VoiceCatalog {
  readonly voices: Voice[] = voiceData as Voice[];

  list(query = ""): Voice[] {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return [...this.voices];
    return this.voices.filter((voice) =>
      [voice.id, voice.name, voice.description, ...voice.tags, ...voice.languages]
        .join(" ")
        .toLocaleLowerCase()
        .includes(needle),
    );
  }
}
