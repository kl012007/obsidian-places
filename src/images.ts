import { getIcon } from "obsidian";
import { POI_CLASSES } from "./poi";

const STAR = new Path2D("M12 2.6l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5L12 17.4l-5.8 3.1 1.1-6.5L2.6 9.4l6.5-.9z");
/** A pin with its point at 0, 0. */
const PIN = new Path2D("M0 0C-3-7-15-13-15-26a15 15 0 0 1 30 0C15-13 3-7 0 0z");

/**
 * Draws the dots, pins and groups. The map asks for each picture by its name the first time it needs
 * it, so there are only as many as there are on screen.
 */
export class Images {
  private icons = new Map<string, HTMLImageElement>();
  readonly ratio = Math.min(3, Math.max(2, Math.ceil(window.devicePixelRatio || 1)));

  constructor(private colors: { dark: boolean; font: string; surface: string; text: string }) {}

  /** Icons have to be loaded before they can be drawn. */
  async load(names: string[]): Promise<void> {
    await Promise.all(
      [...new Set(names)].filter((n) => !this.icons.has(n)).map(async (name) => {
        const svg = getIcon(name) ?? getIcon("map-pin");
        if (!svg) return;
        svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
        svg.setAttribute("width", "72");
        svg.setAttribute("height", "72");
        svg.setAttribute("stroke", "#fff");
        const image = new Image();
        image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg).replace(/currentColor/g, "#fff"))}`;
        await image.decode().then(() => this.icons.set(name, image)).catch(() => undefined);
      })
    );
  }

  /** The icons of the categories that things on the background map belong to. */
  poiIcon: (category: string) => string = () => "map-pin";

  /** The picture with this name, or nothing if it isn't one of ours. */
  draw(id: string): ImageData | null {
    const [kind, ...rest] = id.split("|");
    return kind === "dot" ? this.dot(rest) : kind === "pin" ? this.pin(rest) : kind === "group" ? this.group(rest) : kind === "poi" ? this.poi(rest[0]) : null;
  }

  private canvas(size: number, height = size): CanvasRenderingContext2D {
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(size * this.ratio);
    canvas.height = Math.round(height * this.ratio);
    const c = canvas.getContext("2d", { willReadFrequently: true })!;
    c.scale(this.ratio, this.ratio);
    return c;
  }
  private data = (c: CanvasRenderingContext2D): ImageData => c.getImageData(0, 0, c.canvas.width, c.canvas.height);

  private icon(c: CanvasRenderingContext2D, name: string, x: number, y: number, size: number): void {
    const image = this.icons.get(name);
    if (image) c.drawImage(image, x - size / 2, y - size / 2, size, size);
  }

  private star(c: CanvasRenderingContext2D, x: number, y: number): void {
    c.save();
    c.translate(x - 7.5, y - 7.5);
    c.scale(0.625, 0.625);
    c.lineJoin = "round";
    c.lineWidth = 4.5;
    c.strokeStyle = this.colors.surface;
    c.stroke(STAR);
    c.fillStyle = "#f5b301";
    c.fill(STAR);
    c.restore();
  }

  /** dot|colour|icon|1 for a favourite */
  private dot([color, icon, favourite]: string[]): ImageData {
    const c = this.canvas(36);
    c.shadowColor = "rgba(0, 0, 0, 0.35)";
    c.shadowBlur = 3 * this.ratio;
    c.shadowOffsetY = this.ratio;
    c.fillStyle = this.colors.surface;
    c.beginPath();
    c.arc(18, 18, 13, 0, 7);
    c.fill();
    c.shadowColor = "transparent";
    c.fillStyle = color;
    c.beginPath();
    c.arc(18, 18, 11.3, 0, 7);
    c.fill();
    this.icon(c, icon, 18, 18, 13);
    if (favourite) this.star(c, 27.5, 8.5);
    return this.data(c);
  }

  /** The same, for the place that is chosen */
  private pin([color, icon, favourite]: string[]): ImageData {
    const c = this.canvas(44, 52);
    c.translate(22, 49);
    c.shadowColor = "rgba(0, 0, 0, 0.4)";
    c.shadowBlur = 4 * this.ratio;
    c.shadowOffsetY = this.ratio;
    c.fillStyle = color;
    c.fill(PIN);
    c.shadowColor = "transparent";
    c.lineWidth = 2;
    c.strokeStyle = this.colors.surface;
    c.stroke(PIN);
    this.icon(c, icon, 0, -26, 17);
    if (favourite) this.star(c, 12, -38);
    return this.data(c);
  }

  private poi(kind: string): ImageData {
    const c = this.canvas(18);
    c.fillStyle = this.colors.dark ? "#59606b" : "#a39d92";
    c.beginPath();
    c.arc(9, 9, 7.5, 0, 7);
    c.fill();
    this.icon(c, this.poiIcon(POI_CLASSES[kind] ?? "other"), 9, 9, 9.5);
    return this.data(c);
  }

  /** group|count|colour:places|colour:places: a ring that shows which lists the places are on */
  private group([count, ...slices]: string[]): ImageData {
    const n = Number(count);
    const r = n < 10 ? 17 : n < 100 ? 20 : n < 1000 ? 24 : 28;
    const size = r * 2 + 8;
    const c = this.canvas(size);
    const m = size / 2;
    c.shadowColor = "rgba(0, 0, 0, 0.3)";
    c.shadowBlur = 4 * this.ratio;
    c.shadowOffsetY = this.ratio;
    c.fillStyle = this.colors.surface;
    c.beginPath();
    c.arc(m, m, r, 0, 7);
    c.fill();
    c.shadowColor = "transparent";
    const parts = slices.map((s) => [s.slice(0, 7), Number(s.slice(8))] as const).filter(([, v]) => v > 0);
    const sum = parts.reduce((t, [, v]) => t + v, 0);
    let angle = -Math.PI / 2;
    c.lineWidth = 4;
    for (const [color, v] of parts) {
      const to = angle + (v / sum) * Math.PI * 2;
      c.strokeStyle = color;
      c.beginPath();
      c.arc(m, m, r - 3.5, angle, to);
      c.stroke();
      angle = to;
    }
    c.fillStyle = this.colors.text;
    c.font = `600 ${n < 1000 ? 12.5 : 11.5}px ${this.colors.font}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText(n < 1000 ? count : `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`, m, m + 0.7);
    return this.data(c);
  }
}
