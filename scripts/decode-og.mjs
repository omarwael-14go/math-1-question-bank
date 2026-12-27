// Decodes the link-preview image (og.png, 1200x630) from its base64 text
// form into public/, so Vite copies it to dist/og.png and the site serves
// it at https://math-1-question-bank.vercel.app/og.png for og:image.
// The image is stored as text (scripts/og.png.b64) because the GitHub
// snapshot push that feeds Vercel is text-only and cannot carry binaries.
// Runs automatically before `npm run build` and `npm run dev`.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const b64 = readFileSync(join(root, "scripts", "og.png.b64"), "utf8");
const png = Buffer.from(b64.replace(/\s+/g, ""), "base64");

// Fail the build loudly rather than ship a broken preview image.
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIGNATURE)) {
  throw new Error("scripts/og.png.b64 did not decode to a PNG file");
}
const width = png.readUInt32BE(16);
const height = png.readUInt32BE(20);
if (width !== 1200 || height !== 630) {
  throw new Error(`og.png must be 1200x630, decoded image is ${width}x${height}`);
}

mkdirSync(join(root, "public"), { recursive: true });
writeFileSync(join(root, "public", "og.png"), png);
console.log(`og.png: wrote public/og.png (${width}x${height}, ${png.length} bytes)`);
