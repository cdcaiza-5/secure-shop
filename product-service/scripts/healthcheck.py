import os
import ssl
import sys
from urllib.request import urlopen

port = os.environ.get("PORT", "8000")
url = f"https://127.0.0.1:{port}/health" if os.environ.get("MTLS_ENABLED") == "true" else f"http://127.0.0.1:{port}/health"
context = None
if url.startswith("https"):
    context = ssl.create_default_context(cafile=os.environ["TLS_CA_FILE"])
    context.load_cert_chain(
        certfile=os.environ["TLS_CERT_FILE"],
        keyfile=os.environ["TLS_KEY_FILE"],
    )

try:
    with urlopen(url, context=context, timeout=4) as response:
        sys.exit(0 if response.status == 200 else 1)
except Exception:
    sys.exit(1)