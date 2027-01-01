# Third-party notices

StepAudio Studio is independently implemented and does not fork or bundle community Step Code desktop plugins.

The built server and frontend include third-party npm packages under their own licenses, including:

- `@modelcontextprotocol/sdk` — MIT
- `fastify` — MIT; transitive dependencies retain their own licenses
- `zod` — MIT
- `ws` — MIT
- `react` / `react-dom` — MIT

Build tooling includes `esbuild`, `vite`, `typescript`, and `vitest`; these are not required at runtime after packaging.

License notices embedded by the bundlers remain in the generated bundles where provided. No API keys, tokens, cookies, user configuration, or generated audio are included in the plugin archive.
