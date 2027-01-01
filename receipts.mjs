// Signed /pre-trade receipts. The private key is read only from RECEIPT_SIGNING_KEY.
// The key value is never logged, returned, or written by this module.

import { createHash, createPrivateKey, createPublicKey, sign, verify, randomUUID } from "node:crypto";

export const RECEIPT_ALG = "Ed25519";
export const RECEIPT_CANONICALIZATION = "RFC8785-JCS";

function jcsNumber(value) {
  if (!Number.isFinite(value)) throw new Error("JCS cannot serialize a non-finite number");
  if (Object.is(value, -0)) return "0";
  return JSON.stringify(value);
}

export function canonicalizeJcs(value) {
  if (value === null) return "null";
  const type = typeof value;
  if (type === "boolean") return value ? "true" : "false";
  if (type === "number") return jcsNumber(value);
  if (type === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalizeJcs(item)).join(",")}]`;
  if (type === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJcs(value[key])}`).join(",")}}`;
  }
  throw new Error(`JCS cannot serialize ${type}`);
}

export function receiptPayload(result) {
  const copy = result && typeof result === "object" && !Array.isArray(result) ? { ...result } : {};
  delete copy.receipt;
  return copy;
}

function readSigningKey(env = process.env) {
  const raw = String(env?.RECEIPT_SIGNING_KEY || "").trim();
  return raw || null;
}

function loadPrivateKey(raw) {
  if (raw.includes("BEGIN PRIVATE KEY")) return createPrivateKey(raw);
  const buf = Buffer.from(raw, raw.startsWith("0x") ? "hex" : "base64");
  if (buf.length === 32) {
    return createPrivateKey({
      key: Buffer.concat([
        Buffer.from("302e020100300506032b657004220420", "hex"),
        buf,
      ]),
      format: "der",
      type: "pkcs8",
    });
  }
  return createPrivateKey({ key: buf, format: "der", type: "pkcs8" });
}

export function publicKeyInfo(env = process.env) {
  const raw = readSigningKey(env);
  if (!raw) {
    return {
      configured: false,
      reason: "signing key not configured",
    };
  }
  const privateKey = loadPrivateKey(raw);
  const publicKey = createPublicKey(privateKey);
  const spki = publicKey.export({ type: "spki", format: "der" });
  const fingerprint = createHash("sha256").update(spki).digest("hex");
  return {
    configured: true,
    key_id: `ed25519-${fingerprint.slice(0, 16)}`,
    alg: RECEIPT_ALG,
    public_key: spki.toString("base64"),
    fingerprint,
    canonicalization: RECEIPT_CANONICALIZATION,
    created: String(env?.RECEIPT_SIGNING_KEY_CREATED || "").trim() || null,
  };
}

export function attachReceipt(result, { env = process.env, now = new Date(), scanId = randomUUID() } = {}) {
  const body = result && typeof result === "object" ? { ...result } : {};
  const raw = readSigningKey(env);
  if (!raw) {
    body.receipt = { signed: false, reason: "signing key not configured" };
    return body;
  }
  const info = publicKeyInfo(env);
  const issuedAt = now.toISOString();
  const unsigned = {
    ...receiptPayload(body),
    receipt: {
      signed: true,
      scan_id: scanId,
      issued_at: issuedAt,
      signer: info.key_id,
      alg: RECEIPT_ALG,
    },
  };
  const signature = sign(null, Buffer.from(canonicalizeJcs(unsigned), "utf8"), loadPrivateKey(raw)).toString("base64");
  body.receipt = { ...unsigned.receipt, signature };
  return body;
}

export function verifyReceipt({ receipt, result, env = process.env } = {}) {
  if (!receipt || typeof receipt !== "object") return { valid: false, reason: "receipt is missing" };
  if (receipt.signed === false) return { valid: false, reason: receipt.reason || "receipt is not signed" };
  const info = publicKeyInfo(env);
  if (!info.configured) return { valid: false, reason: "signing key not configured" };
  if (receipt.alg !== RECEIPT_ALG) return { valid: false, reason: "unsupported algorithm" };
  if (receipt.signer !== info.key_id) return { valid: false, reason: "signer does not match the published key" };
  if (!receipt.signature || !receipt.scan_id || !receipt.issued_at) {
    return { valid: false, reason: "receipt is missing scan_id, issued_at, or signature" };
  }
  const unsigned = {
    ...receiptPayload(result),
    receipt: {
      signed: true,
      scan_id: receipt.scan_id,
      issued_at: receipt.issued_at,
      signer: receipt.signer,
      alg: receipt.alg,
    },
  };
  try {
    const ok = verify(
      null,
      Buffer.from(canonicalizeJcs(unsigned), "utf8"),
      createPublicKey({ key: Buffer.from(info.public_key, "base64"), format: "der", type: "spki" }),
      Buffer.from(String(receipt.signature), "base64")
    );
    return ok ? { valid: true, reason: "signature matches the canonical result" } : { valid: false, reason: "signature does not match" };
  } catch {
    return { valid: false, reason: "signature could not be verified" };
  }
}
