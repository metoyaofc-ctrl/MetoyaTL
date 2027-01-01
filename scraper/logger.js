import fs from "node:fs";
import path from "node:path";

const LOG_DIR = path.resolve(process.cwd(), "logs");

function writeLog(level, source, message, meta = null) {
  const timestamp = new Date().toISOString();
  const entry = { timestamp, level, source, message, ...(meta ? { meta } : {}) };
  const line = `[${timestamp}] [${level}] [${source}] ${message}${
    meta ? ` | ${JSON.stringify(meta)}` : ""
  }`;

  if (level === "ERROR") console.error(line);
  else if (level === "WARN") console.warn(line);
  else console.log(line);

  try {
    if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, "scraper.log"), JSON.stringify(entry) + "\n");
  } catch {
    // Abaikan jika filesystem read-only
  }
}

export const logger = {
  info: (source, message, meta) => writeLog("INFO", source, message, meta),
  warn: (source, message, meta) => writeLog("WARN", source, message, meta),
  error: (source, message, meta) => writeLog("ERROR", source, message, meta),
};
