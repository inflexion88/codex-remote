import { execFileSync } from "node:child_process";

export interface AppleTerminalSnapshot {
  tty: string;
  busy: boolean;
  history: string;
}

const NOT_FOUND = "__CODEX_REMOTE_NOT_FOUND__";
const SPLIT_MARKER = "__CODEX_REMOTE_SPLIT__";

export function readAppleTerminalSnapshot(tty: string): AppleTerminalSnapshot | null {
  const normalizedTty = tty.trim();
  if (!normalizedTty) {
    return null;
  }

  const script = [
    'tell application "Terminal"',
    "repeat with w in windows",
    "repeat with t in tabs of w",
    `if (tty of t) is "${escapeAppleScriptString(normalizedTty)}" then`,
    'set busyText to (busy of t as text)',
    "set outputText to history of t",
    `return busyText & linefeed & "${SPLIT_MARKER}" & linefeed & outputText`,
    "end if",
    "end repeat",
    "end repeat",
    "end tell",
    `return "${NOT_FOUND}"`,
  ];

  let raw = "";
  try {
    raw = execFileSync("osascript", script.flatMap((line) => ["-e", line]), {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }).trimEnd();
  } catch {
    return null;
  }

  if (!raw || raw === NOT_FOUND) {
    return null;
  }

  const markerIndex = raw.indexOf(`\n${SPLIT_MARKER}\n`);
  if (markerIndex === -1) {
    return null;
  }

  const busyText = raw.slice(0, markerIndex).trim().toLowerCase();
  const history = raw.slice(markerIndex + SPLIT_MARKER.length + 2);

  return {
    tty: normalizedTty,
    busy: busyText === "true",
    history,
  };
}

export function findAppleTerminalTtyBySessionId(sessionId: string): string | null {
  const normalizedSessionId = sessionId.trim();
  if (!normalizedSessionId) {
    return null;
  }

  const script = [
    'tell application "Terminal"',
    "repeat with w in windows",
    "repeat with t in tabs of w",
    "try",
    "set tabHistory to history of t",
    "on error",
    'set tabHistory to ""',
    "end try",
    `if tabHistory contains "${escapeAppleScriptString(normalizedSessionId)}" then`,
    "return tty of t",
    "end if",
    "end repeat",
    "end repeat",
    "end tell",
    `return "${NOT_FOUND}"`,
  ];

  try {
    const tty = execFileSync("osascript", script.flatMap((line) => ["-e", line]), {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }).trim();

    return tty && tty !== NOT_FOUND ? tty : null;
  } catch {
    return null;
  }
}

export function submitAppleTerminalLine(tty: string, input: string): boolean {
  const normalizedTty = tty.trim();
  if (!normalizedTty) {
    return false;
  }

  const normalizedInput = input.replace(/\r?\n/g, "\n").trimEnd();
  const script = [
    'tell application "Terminal"',
    "repeat with w in windows",
    "repeat with t in tabs of w",
    `if (tty of t) is "${escapeAppleScriptString(normalizedTty)}" then`,
    `do script "${escapeAppleScriptString(normalizedInput)}" in t`,
    'return "ok"',
    "end if",
    "end repeat",
    "end repeat",
    "end tell",
    `return "${NOT_FOUND}"`,
  ];

  try {
    const result = execFileSync("osascript", script.flatMap((line) => ["-e", line]), {
      encoding: "utf8",
      maxBuffer: 8 * 1024 * 1024,
    }).trim();

    return result === "ok";
  } catch {
    return false;
  }
}

function escapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
