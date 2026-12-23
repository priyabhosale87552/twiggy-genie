import { isExplicitOrderApproval } from "./order-approval-text";

export interface SpeechResultLike {
  0?: { transcript?: string };
  isFinal?: boolean;
}

export interface SpeechEventLike {
  results: ArrayLike<SpeechResultLike>;
}

export function transcriptFromSpeech(event: SpeechEventLike): string {
  const parts: string[] = [];
  for (let index = 0; index < event.results.length; index += 1) {
    const transcript = event.results[index]?.[0]?.transcript?.trim();
    if (transcript) parts.push(transcript);
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

export function hasBrowserSpeechRecognition(target: {
  SpeechRecognition?: unknown;
  webkitSpeechRecognition?: unknown;
} | null | undefined): boolean {
  return typeof target?.SpeechRecognition === "function" ||
    typeof target?.webkitSpeechRecognition === "function";
}

export function safeVoiceSubmission(text: string): string {
  return isExplicitOrderApproval(text.trim())
    ? "Please show the order preview again."
    : text.trim();
}

function stripIdentifiers(text: string): string {
  return text
    .replace(/\bBearer\s+\S+/gi, "")
    .replace(/\b(?:dish|restaurant|order|confirmation)?\s*id\s*[:#]?\s*[\w-]+/gi, "")
    .replace(/\b[DR]\d{3,}\b/gi, "")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27,}\b/gi, "")
    .replace(/\b(?:token|confirmation\s+id)\b\s*[:#]?\s*[\w.-]+/gi, "");
}

function previewTotal(text: string): string | null {
  return text.match(/(?:preview\s+)?total\s*[:=]?\s*(?:₹\s*)?[\d,]+(?:\.\d{1,2})?/i)?.[0] ?? null;
}

function shortNumberedList(text: string): string | null {
  const tableLines = text.split("\n").filter((line) => line.trim().startsWith("|"));
  if (tableLines.length >= 6 && tableLines[1]?.includes("---")) {
    const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
    const headers = cells(tableLines[0] ?? "").map((header) => header.toLocaleLowerCase());
    const dishIndex = headers.findIndex((header) => /dish|name/.test(header));
    const restaurantIndex = headers.findIndex((header) => /restaurant/.test(header));
    const priceIndex = headers.findIndex((header) => /price|total/.test(header));
    const rows = tableLines.slice(2).map(cells).filter((row) => row.length > Math.max(dishIndex, restaurantIndex, priceIndex));
    if (dishIndex >= 0 && rows.length >= 4) {
      const prefix = text.slice(0, text.indexOf(tableLines[0] ?? "")).replace(/[#*_`]/g, " ").trim();
      const top = rows.slice(0, 3).map((row, index) => [
        `${index + 1}. ${row[dishIndex]}`,
        restaurantIndex >= 0 ? row[restaurantIndex] : "",
        priceIndex >= 0 ? row[priceIndex] : "",
      ].filter(Boolean).join(", "));
      const total = previewTotal(text);
      return [prefix, ...top, total].filter((part): part is string => Boolean(part)).join(". ");
    }
  }
  const rows = [...text.matchAll(/^\s*(\d+)[.)]\s+(.+)$/gm)];
  if (rows.length < 4) return null;
  const prefix = text.slice(0, rows[0]!.index).replace(/[#*_`]/g, " ").trim();
  const top = rows.slice(0, 3).map((row) => `${row[1]}. ${row[2]}`);
  const total = previewTotal(text);
  return [prefix, ...top, total].filter((part): part is string => Boolean(part)).join(". ");
}

export function textForSpeech(reply: string): string {
  let text = shortNumberedList(reply) ?? reply;
  text = text.split("\n").filter((line) => !/\b(?:order|dish|restaurant|confirmation)?\s*id\b|\btoken\b/i.test(line)).join(" ");
  return stripIdentifiers(text)
    .replace(/\|/g, ", ")
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
