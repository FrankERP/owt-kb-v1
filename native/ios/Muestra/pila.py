"""Muestra only: what the main thread was doing, from `sample` files: the app's own and the system's frames, by share.
Leaves out the launch (dyld, first scene) by skipping files whose stacks hold _dyld_sim_prepare when asked with -L."""
import re, sys, collections, gzip
args = sys.argv[1:]; skip = "-L" in args; only = [a[2:] for a in args if a.startswith("-o")]; files = [a for a in args if not a.startswith("-")]
tot = 0; incl = collections.Counter(); leaf = collections.Counter(); IDLE = ("mach_msg", "semaphore_wait")
def op(f): return gzip.open(f, "rt", errors="replace") if f.endswith(".gz") else open(f, errors="replace")
for f in files:
    lines = list(op(f)); first = True
    if skip and any("dyld_sim_prepare" in l for l in lines[:200]): continue
    main = False; stack = []
    def flush(depth):
        while stack and stack[-1][0] >= depth:
            d, c, nm, kids = stack.pop(); leaf[nm] += max(0, c - kids)
    for l in lines:
        if re.match(r"\s+\d+ Thread_", l):
            flush(-1); main = first; first = False; continue
        if l.startswith("Total number"): flush(-1); main = False
        if not main: continue
        m = re.match(r"^([\s+!:|]*)(\d+) (.+?)  \(in (.+?)\)", l)
        if not m: continue
        depth = len(m.group(1)); n = int(m.group(2)); name = m.group(3)[:170] + " [" + m.group(4) + "]"
        flush(depth)
        if stack: stack[-1][3] += n
        else: tot += n
        if name not in [s[2] for s in stack]: incl[name] += n
        stack.append([depth, n, name, 0])
    flush(-1)
idle = sum(c for n, c in leaf.items() if any(i in n for i in IDLE))
busy = max(1, tot - idle); print(f"muestras hilo principal {tot}, ocupado {busy} ({100*busy//max(1,tot)}%)")
print("-- incluido"); [print(f"{100*c/busy:5.1f}% {n}") for n, c in incl.most_common(260 if not only else 100000) if c < busy * 1.02 and (not only or any(o in n for o in only))]
print("-- hoja"); [print(f"{100*c/busy:5.1f}% {n}") for n, c in leaf.most_common(45) if not any(i in n for i in IDLE)]
