import { readFileSync } from "node:fs";
import esbuild from "esbuild";

// BRAT only downloads main.js, manifest.json and styles.css, so the map's
// worker and the outline of the world are embedded in main.js. Nothing is
// loaded from another server to run.
const worker = await esbuild.build({
  entryPoints: ["node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"],
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: true,
  write: false,
  legalComments: "none",
});

await esbuild.build({
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian"],
  format: "cjs",
  target: "es2020",
  minify: true,
  legalComments: "none",
  define: { "import.meta.url": '""' },
  plugins: [
    {
      name: "embedded",
      setup(build) {
        const texts = { "map-worker": worker.outputFiles[0].text, "world-data": readFileSync("data/world.json", "utf8") };
        build.onResolve({ filter: /^(map-worker|world-data)$/ }, ({ path }) => ({ path, namespace: "text" }));
        build.onLoad({ filter: /.*/, namespace: "text" }, ({ path }) => ({ contents: texts[path], loader: "text" }));
      },
    },
  ],
  outfile: "main.js",
});
