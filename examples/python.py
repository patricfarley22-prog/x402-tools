import os
import requests

url = "https://x402-tools.onrender.com/pre-trade?chain=base&address=0x4200000000000000000000000000000000000006"
key = os.getenv("EVM_PRIVATE_KEY")
if key:
    from eth_account import Account
    from x402 import x402ClientSync
    from x402.http.clients import x402_requests
    from x402.mechanisms.evm import EthAccountSigner
    from x402.mechanisms.evm.exact.register import register_exact_evm_client
    client = x402ClientSync()
    register_exact_evm_client(client, EthAccountSigner(Account.from_key(key)))
    session = x402_requests(client)
else:
    session = requests.Session()
res = session.get(url, timeout=20)
if res.status_code == 402:
    print("HTTP 402 Payment Required")
else:
    body = res.json()
    skip = body.get("verdict_rating") == "HIGH_RISK" or body.get("can_sell") is False
    print("skip buy" if skip else "pre-trade", body.get("verdict_rating"), body.get("can_sell"))
