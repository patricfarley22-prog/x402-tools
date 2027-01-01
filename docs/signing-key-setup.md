# Set up the receipt signing key

This is for Patric. You do this once on a laptop. You do not paste the private key into chat, email, or the code.

The shop can sign `/pre-trade` results so a buyer can check that a result was issued by this shop and was not changed. The secret key stays in Render. The public key is shown on the website.

## What you need

- A laptop with this project folder open
- Your Render login
- About five minutes

## Steps

1. Open the project folder on the laptop.
2. Open a terminal in that folder.
3. Run:

```bash
node scripts/generate-signing-key.mjs
```

4. The screen prints a public key. It does **not** print the private key.
5. A new file appears in the folder: `receipt-signing-key.pem`. Only your user account can read it.
6. Open that file in a text editor. Select all of the text and copy it.
7. In the browser, open Render.
8. Open the **x402-tools** service.
9. Open **Environment**.
10. Add a variable named `RECEIPT_SIGNING_KEY`.
11. Paste the copied text as the value. Save.
12. If Render asks to redeploy, allow the redeploy.
13. Delete `receipt-signing-key.pem` from the laptop. Empty the trash if the file is there too.
14. After the deploy finishes, open `https://x402-tools.onrender.com/.well-known/x402-tools-signing-key`. It should say the key is configured and show the public key. It must not show the private key.

## If something looks wrong

- If the well-known page says the signing key is not configured, the Render variable is missing or the service has not redeployed yet.
- If you lose the `.pem` file before pasting it into Render, run the generate command again and use the new key.
- Do not send the private key to anyone. The public key is the only part that is meant to be shared.
