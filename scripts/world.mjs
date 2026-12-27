// Makes data/world.json, the outline of the world that is part of the plugin.
// Source: Natural Earth 1:50m countries (public domain). Download
// https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson
// and run: node scripts/world.mjs <that file>
import { readFileSync, writeFileSync } from "node:fs";
import { feature } from "topojson-client";
import { topology } from "topojson-server";
import { filter, filterWeight, presimplify, quantile, simplify } from "topojson-simplify";

const countries = JSON.parse(readFileSync(process.argv[2], "utf8"));

/** Where each name goes, and from which zoom level on. */
const labels = countries.features
  .map(({ properties: p }) => [p.NAME_EN || p.NAME, +p.LABEL_X.toFixed(2), +p.LABEL_Y.toFixed(2), Math.max(0, p.MIN_LABEL - 1)])
  .sort((a, b) => a[3] - b[3]);

let topo = topology({ c: { type: "FeatureCollection", features: countries.features.map((f) => ({ type: "Feature", properties: {}, geometry: f.geometry })) } });
topo = presimplify(topo);
const min = quantile(topo, 0.4);
topo = simplify(topo, min);
topo = filter(topo, filterWeight(topo, min));
const out = JSON.stringify({ labels, topology: topology({ c: feature(topo, topo.objects.c) }, 30000) });
writeFileSync(new URL("../data/world.json", import.meta.url), out);
console.log(`${labels.length} countries, ${Math.round(out.length / 1024)} KB`);
