#!/bin/bash
# render.sh OUT : the simulator's render server's CPU (ms), five times a second, until killed
while true; do
  python3 - <<'P' >> "$1"
import subprocess, time
t = time.time() * 1000; tot = 0
for l in subprocess.run(["ps", "-axo", "cputime,comm"], capture_output=True, text=True).stdout.splitlines()[1:]:
    c, n = l.split(None, 1)
    if n.endswith("/backboardd") or "SimRenderServer" in n or "SimMetalHost" in n or n.endswith("MTLCompilerService"):
        m, s = c.rsplit(":", 1); h = 0
        if ":" in m: h, m = m.split(":")
        tot += (int(h) * 3600 + int(m) * 60 + float(s)) * 1000
print(f"{t:.0f} {tot:.0f}")
P
  sleep 0.15
done
