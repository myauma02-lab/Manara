// Server-only helpers. Count streamed bytes, not merely Content-Length (which
// can be missing or misleading). No provider or network call on invalid input.
export class RequestLimitError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export async function boundedBody(request: Request, maxBytes: number, timeoutMs = 15_000): Promise<Uint8Array<ArrayBuffer>> {
  const declared = request.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    throw new RequestLimitError(413, "Ukuran permintaan melebihi batas");
  }
  if (!request.body) throw new RequestLimitError(400, "Permintaan kosong");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; void reader.cancel().catch(() => {}); }, timeoutMs);
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (timedOut) throw new RequestLimitError(408, "Waktu membaca permintaan habis");
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        void reader.cancel().catch(() => {});
        throw new RequestLimitError(413, "Ukuran permintaan melebihi batas");
      }
      chunks.push(value);
    }
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
  const output = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.byteLength; }
  return output;
}

// Per-process rate/concurrency guard, not a distributed or per-IP firewall.
// A fixed global bucket avoids trusting spoofable X-Forwarded-For headers.
export function requestBudget(maxPerMinute: number, maxConcurrent: number, maxPerActor = maxPerMinute) {
  let started = 0, count = 0, inflight = 0;
  const actors = new Map<string, number>();
  return (actor = "global"): (() => void) | null => {
    const now = Date.now();
    if (now - started >= 60_000) { started = now; count = 0; actors.clear(); }
    const used = actors.get(actor) ?? 0;
    if (count >= maxPerMinute || inflight >= maxConcurrent || used >= maxPerActor) return null;
    count++; inflight++; actors.set(actor, used + 1);
    let released = false;
    return () => { if (!released) { released = true; inflight--; } };
  };
}

export const privateHeaders = { "Cache-Control": "private, no-store" };
