"""Synthetic load generator for victim gateway."""

import os
import time
import urllib.request

TARGET = os.environ.get("TARGET_URL", "http://gateway:80")
MULT = max(1, int(os.environ.get("LOAD_MULTIPLIER", "1")))

if __name__ == "__main__":
    while True:
        for _ in range(MULT):
            try:
                urllib.request.urlopen(f"{TARGET}/health", timeout=2).read()
            except Exception:
                pass
        time.sleep(0.5)
