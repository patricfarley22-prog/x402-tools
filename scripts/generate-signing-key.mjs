#!/usr/bin/env node
// Generate an Ed25519 receipt key locally. Prints only the public key.
// The private key is written to a 0600 file and is never printed.

import fs from "node:fs";
import path from "node:path";
import { generateKeyPairSync, createHash } from "node:crypto";

const outPath = path.resolve(process.argv[2] || "receipt-signing-key.pem");
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const pem = privateKey.export({ type: "pkcs8", format: "pem" });
fs.writeFileSync(outPath, pem, { mode: 0o600 });
fs.chmodSync(outPath, 0o600);

const spki = publicKey.export({ type: "spki", format: "der" });
const fingerprint = createHash("sha256").update(spki).digest("hex");
console.log("Public key only. The private key was not printed.");
console.log(`key_id: ed25519-${fingerprint.slice(0, 16)}`);
console.log(`alg: Ed25519`);
console.log(`public_key: ${spki.toString("base64")}`);
console.log(`fingerprint: ${fingerprint}`);
console.log(`Private key written to ${outPath} with owner-only permissions.`);
console.log("Next: paste that file's contents into Render → x402-tools → Environment → RECEIPT_SIGNING_KEY.");
console.log("Then delete the local file.");
