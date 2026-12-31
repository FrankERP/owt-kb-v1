"""Muestra only, never merged: sums up what Medidor wrote."""
import json, sys
rows = [json.loads(l) for l in open(sys.argv[1])]
def q(v, p): v = sorted(v); return v[min(len(v) - 1, int(p * len(v)))] if v else 0
for r in rows:
    c = r["cpu"]; big = [x for x in c if x > 0.3]
    print(f"{r['que']:8} {r['dura']:6.0f}ms pasos {len(big):3} peor {max(c):6.1f} (en {c.index(max(c))}) p50 {q(big,.5):5.1f} p90 {q(big,.9):5.1f} suma {sum(c):6.0f} | wall peor {max(r['wall']):6.1f} | huecos>20ms {sum(1 for g in r['gaps'] if g > 20)} peor {max(r['gaps'] or [0]):5.0f}")
for k in sorted({r["que"] for r in rows}):
    rs = [r for r in rows if r["que"] == k]; w = [max(r["cpu"]) for r in rs]; b = [x for r in rs for x in r["cpu"] if x > 0.3]
    print(f"== RESUMEN {k}: {len(rs)} veces, peor cuadro mediana {q(w,.5):.1f} maximo {max(w):.1f}; cuadro normal p50 {q(b,.5):.1f} p90 {q(b,.9):.1f}; cuadros de mas de 8.3 ms por vez {sum(1 for x in b if x>8.3)/len(rs):.1f}")
