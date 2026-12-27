import type { Settings } from "./settings-data";
import { S } from "./strings";

/** The Bases file with a table for each list and a view with pictures. */
export function tableFile(settings: Pick<Settings, "lists">): string {
  const text = (s: string) => JSON.stringify(s);
  const columns = ["file.name", "score", "category", "city", "country", "visited", "favourite"];
  const table = (name: string, filter: string, order: string[]) =>
    [
      "  - type: table",
      `    name: ${text(name)}`,
      ...(filter ? ["    filters:", "      and:", `        - ${text(filter)}`] : []),
      "    order:",
      ...order.map((c) => `      - ${c}`),
      "    sort:",
      "      - property: score",
      "        direction: DESC",
      "      - property: file.name",
      "        direction: ASC",
    ].join("\n");
  return [
    "filters:",
    "  and:",
    "    - '!coordinates.isEmpty()'",
    "properties:",
    "  file.name:",
    "    displayName: Name",
    "views:",
    table(S.base.all, "", ["file.name", "status", ...columns.slice(1)]),
    ...settings.lists.map((l) => table(l.name, `status == ${text(l.name)}`, l.visited ? columns : columns.filter((c) => c !== "visited"))),
    "  - type: cards",
    `    name: ${text(S.base.pictures)}`,
    "    filters:",
    "      and:",
    "        - '!image.isEmpty()'",
    "    order:",
    "      - file.name",
    "      - score",
    "      - city",
    "    image: note.image",
    "    imageAspectRatio: 0.7",
    "",
  ].join("\n");
}
