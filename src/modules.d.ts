declare module "map-worker" {
  /** The map's worker, as code. */
  const code: string;
  export default code;
}
declare module "world-data" {
  /** data/world.json, as text. It is only read when a map opens. */
  const text: string;
  export default text;
}
