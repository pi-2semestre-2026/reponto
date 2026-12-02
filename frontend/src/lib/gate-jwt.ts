export const GATE_COOKIE = "reponto_gate";
export const GATE_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson(value: string): Record<string, unknown> | null {
  try {
    return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value))) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function verifyGateToken(token: string, secret: string): Promise<boolean> {
  if (!token || !secret) return false;
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [header, payload, signature] = parts;

  const headerJson = decodeJson(header);
  const payloadJson = decodeJson(payload);
  if (!headerJson || !payloadJson) return false;
  if (headerJson.alg !== "HS256") return false;
  if (payloadJson.gate !== 1) return false;
  const expiresAt = typeof payloadJson.exp === "number" ? payloadJson.exp : 0;
  if (expiresAt <= Math.floor(Date.now() / 1000)) return false;

  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(signature) as BufferSource,
      new TextEncoder().encode(`${header}.${payload}`) as BufferSource,
    );
  } catch {
    return false;
  }
}
