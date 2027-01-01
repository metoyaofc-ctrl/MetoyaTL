import { execFile } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { logger } from "../logger.js";

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_PATH = path.resolve(__dirname, "..", "scrapling_worker.py");

function getPythonBin() {
  return process.env.PYTHON_BIN || (process.platform === "win32" ? "python" : "python3");
}

/**
 * Memanggil `scraper/scrapling_worker.py` melalui `child_process.execFile`
 * sebagai fallback otomatis ketika request Node.js terkena blokir 403 / Cloudflare.
 */
export async function runScraplingWorker({ source, mode, url, timeoutMs = 90000 }) {
  const pythonBin = getPythonBin();
  const args = [WORKER_PATH, "--source", source, "--mode", mode, "--url", url];

  logger.info(source, `Menjalankan fallback Scrapling (${mode}): ${url}`);

  const { stdout, stderr } = await execFileAsync(pythonBin, args, {
    timeout: timeoutMs,
    maxBuffer: 10 * 1024 * 1024,
    env: { ...process.env },
  });

  if (stderr && stderr.trim()) {
    logger.warn(source, `[scrapling stderr] ${stderr.trim().slice(0, 300)}`);
  }

  const lines = String(stdout || "").trim().split(/\r?\n/);
  const lastLine = lines[lines.length - 1] || "{}";
  const parsed = JSON.parse(lastLine);

  logger.info(source, "Hasil fallback Scrapling.", {
    mode,
    status: parsed.status,
    finalUrl: parsed.finalUrl,
    usedStealth: parsed.usedStealth,
    cloudflareDetected: parsed.cloudflareDetected,
    items: Array.isArray(parsed.items) ? parsed.items.length : 0,
    images: Array.isArray(parsed.images) ? parsed.images.length : 0,
    reason: parsed.reason || null,
  });

  return parsed;
}
