"""Start the real program with synthetic data and run the app's Java client against it.

Needs Go, a JDK and org.json: python practice-server/client_test.py --json-jar json.jar
"""
import argparse
import os
from pathlib import Path
import re
import secrets
import socket
import ssl
import hashlib
import subprocess
import tempfile
import time
import urllib.parse
import urllib.request

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SETUP = "http://127.0.0.1:8788"


def private_address() -> str:
    names = socket.gethostbyname_ex(socket.gethostname())[2]
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
        probe.connect(("10.255.255.255", 1))  # Selects a route; sends nothing.
        names.append(probe.getsockname()[0])
    for name in names:
        if re.match(r"10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.", name):
            return name
    raise SystemExit("Kein privates Netz gefunden")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--json-jar", type=Path, required=True)
    parser.add_argument("--address", help="private address of this computer, found automatically if omitted")
    args = parser.parse_args()
    jar = str(args.json_jar.resolve())
    address, password = (args.address or private_address()) + ":8787", secrets.token_hex(12)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder)
        program = work / ("praxis.exe" if os.name == "nt" else "praxis")
        subprocess.run(["go", "build", "-o", str(program), "."], cwd=HERE, check=True)
        sources = [ROOT / "android-wrapper/app/src/main/java/de/kgg/app/KggPracticeClient.java",
                   ROOT / "release-pipeline/tests/java/de/kgg/app/KggPracticeClientTest.java"]
        subprocess.run(["javac", "-encoding", "UTF-8", "-cp", jar, "-d", folder, *map(str, sources)], check=True)
        server = subprocess.Popen([str(program), "-data", str(work / "data")])
        try:
            for _ in range(100):
                try:
                    opener.open(SETUP, timeout=1).read()
                    break
                except OSError:
                    time.sleep(0.1)
            form = urllib.parse.urlencode({"name": "Kayus", "password": password, "repeat": password}).encode()
            page = opener.open(urllib.request.Request(SETUP + "/", form, {"Origin": SETUP}), timeout=20).read().decode()
            assert "eingerichtet" in page, page
            certificate = ssl.PEM_cert_to_DER_cert((work / "data/cert.pem").read_text())
            fingerprint = hashlib.sha256(certificate).hexdigest()
            subprocess.run(["java", "-Dfile.encoding=UTF-8", "-cp", os.pathsep.join((folder, jar)), "de.kgg.app.KggPracticeClientTest",
                            address, fingerprint, password], check=True, timeout=90)
        finally:
            server.terminate()
            server.wait(10)


if __name__ == "__main__":
    main()
