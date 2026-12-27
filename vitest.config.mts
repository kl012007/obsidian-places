import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "happy-dom", server: { deps: { inline: ["obsidian-lan-link"] } } },
  resolve: { alias: { obsidian: new URL("./tests/obsidian.ts", import.meta.url).pathname } },
});
