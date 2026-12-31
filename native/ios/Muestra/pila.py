"""Muestra only: what the main thread was doing, from `sample` files: the app's own and the system's frames, by share."""
import re, sys, collections, glob
tot = 0; incl = collections.Counter(); leaf = collections.Counter()
for f in sys.argv[1:]:
    main = False; stack = []
    for l in open(f, errors="replace"):
        if re.match(r"\s+\d+ Thread_", l): main = "main-thread" in l or "com.apple.main-thread" in l; stack = []; continue
        if l.startswith("Total number"): main = False
        if not main: continue
        m = re.match(r"^([\s+!:|]*)(\d+) (.+?)  \(in (.+?)\)", l)
        if not m: continue
        depth = len(m.group(1)); n = int(m.group(2)); name = m.group(3)[:150] + " [" + m.group(4) + "]"
        while stack and stack[-1][0] >= depth:
            d, c, nm, kids = stack.pop(); leaf[nm] += c - kids
        if stack: stack[-1][3] += n
        else: tot += n
        if name not in [s[2] for s in stack]: incl[name] += n
        stack.append([depth, n, name, 0])
idle = sum(c for n, c in leaf.items() if "mach_msg" in n)
busy = max(1, tot - idle); print(f"muestras hilo principal {tot}, ocupado {busy} ({100*busy//max(1,tot)}%)")
print("-- incluido"); [print(f"{100*c/busy:5.1f}% {n}") for n, c in incl.most_common(170) if c < busy * 1.02]
print("-- hoja"); [print(f"{100*c/busy:5.1f}% {n}") for n, c in leaf.most_common(45) if "mach_msg" not in n]
