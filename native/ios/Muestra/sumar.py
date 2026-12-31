"""Muestra only: joins Fluidez's log with the walk's labels. sumar.py LOG MARKS [RENDER]"""
import json, sys
rows = [json.loads(l) for l in open(sys.argv[1]) if l.strip()]
auto = sys.argv[2] == "-"
marks = [(r["t"], r["marca"]) for r in rows if "marca" in r] if auto else [(float(a), b) for a, b in (l.rstrip("\n").split("\t") for l in open(sys.argv[2]))]
turns = sorted(t for r in rows for t in r.get("vueltas", [])); gaps = sorted(g for r in rows for g in r.get("huecos", []))
downs = sorted(t[0] for r in rows for t in r.get("dedo", []) if t[1] == 1)
bodies = [(r["t"], r["cuerpos"]) for r in rows if "cuerpos" in r]
render = []
if len(sys.argv) > 3:
    for l in open(sys.argv[3]):
        p = l.split()
        if len(p) == 2: render.append((float(p[0]), float(p[1])))
def q(v, p): v = sorted(v); return v[min(len(v) - 1, int(p * len(v)))] if v else 0
WIN = {"abrir-1": 5000, "abrir-2": 5000}
seen = {}
for i, (t, name) in enumerate(marks):
    end = marks[i + 1][0] if i + 1 < len(marks) else t + 4000
    if name.startswith("abrir-") and name[6:].isdigit():
        ini = [r for r in rows if "proceso" in r and t <= r["proceso"] < end]
        if not ini: continue
        a = ini[0]["proceso"]; w = 5000
    elif name == "buscar-letra": a = t; w = 800
    elif auto: a = t; w = 1300
    else:
        d = [x for x in downs if t <= x < end]
        if not d: continue
        a = d[0]; w = 1500 if name.startswith("scroll") else 1100
    b = min(a + w, end)
    ts = [x for x in turns if a <= x[0] < b]; gs = [x for x in gaps if a <= x[0] < b]
    hit = {}
    for bt, c in bodies:
        if a <= bt < b + 1000:
            for k, v in c.items(): hit[k] = hit.get(k, 0) + v
    ra = [c for (x, c) in render if x <= a]; rb = [c for (x, c) in render if x <= b]
    seen.setdefault(name, []).append(dict(
        suma=sum(x[2] for x in ts), peor=max([x[2] for x in ts] or [0]), pared=max([x[1] for x in ts] or [0]),
        c8=sum(1 for x in ts if x[2] > 8.3), c16=sum(1 for x in ts if x[2] > 16.7),
        perdidos=sum(round(g[1] / 16.67) - 1 for g in gs), hueco=max([g[1] for g in gs] or [0]), hit=hit,
        render=(rb[-1] - ra[-1]) if ra and rb else 0, w=b - a))
print(f"{'que':28} veces | CPU hilo ppal ms: suma  peor(med) peor(max) | cuadros >8.3 >16.7 | perdidos hueco(max) | render ms")
for k, v in seen.items():
    n = len(v); m = lambda f: sum(x[f] for x in v) / n
    print(f"{k:28} {n:3} | {m('suma'):7.0f} {q([x['peor'] for x in v], .5):8.1f} {max(x['peor'] for x in v):8.1f} | {m('c8'):5.1f} {m('c16'):5.1f} | {m('perdidos'):5.1f} {max(x['hueco'] for x in v):6.0f} | {m('render'):6.0f}")
print("-- cuerpos por vez (los que mas)")
for k, v in seen.items():
    tot = {}
    for x in v:
        for a, c in x["hit"].items(): tot[a] = tot.get(a, 0) + c / len(v)
    print(f"{k:28}", " ".join(f"{a}={c:.0f}" for a, c in sorted(tot.items(), key=lambda p: -p[1])[:14]))
caps = [r for r in rows if "capas" in r]
if caps:
    print("-- capas en pantalla")
    for i, (t, name) in enumerate(marks):
        end = marks[i + 1][0] if i + 1 < len(marks) else t + 9000
        c = [r["capas"] for r in caps if t + 1000 < r["t"] < end]
        if c: print(f"{name:28}", json.dumps(c[-1], ensure_ascii=False))
