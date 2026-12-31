"""Muestra only: the invented data grown to the real one's size: 20 services with their teams, 170 songs."""
import copy, datetime, json, sys
def grow(data):
    songs = data["/api/app/v1/songs"]["b"]["songs"]
    base = copy.deepcopy(songs)
    words = "Alba Brisa Canto Cielo Dulce Eterna Fuego Gracia Hogar Inmenso Jardín Lumbre Mar Nuevo Ola Paz Quietud Raíz Sol Tierra Unidos Viento Zarza".split()
    for i in range(170 - len(songs)):
        s = copy.deepcopy(base[i % len(base)]); s["id"] = f"g{i}"
        s["title"] = f"{words[i % len(words)]} {['de la tarde','en el valle','sin final','a tu lado','que no se apaga','otra vez','del norte'][i // len(words)]}"
        s["cover"] = f"{s['cover']}?g={i}" if s["cover"] else None; s["coverLarge"] = f"{s['coverLarge']}?g={i}" if s["coverLarge"] else None
        s["slug"] = f"{s['slug']}?g={i}".split("?")[0] + f"-{i}"
        full = data.get("/api/app/v1/songs/" + base[i % len(base)]["slug"])
        if full:
            f = copy.deepcopy(full); f["b"]["song"]["slug"] = s["slug"]; f["b"]["song"]["title"] = s["title"]; data["/api/app/v1/songs/" + s["slug"]] = f
        songs.append(s)
    songs.sort(key=lambda s: s["title"])
    sv = data["/api/app/v1/services"]["b"]["services"]
    kinds = {k: [x for x in sv if x["kind"] == k and x["songs"]] or [x for x in sv if x["kind"] == k] for k in ("saturday", "sunday")}
    pool = [x for s in sv for x in s["songs"]]
    last = max(datetime.date.fromisoformat(x["date"]) for x in sv); day = last; i = 0
    while len(sv) < 20:
        day += datetime.timedelta(days=1)
        kind = {5: "saturday", 6: "sunday"}.get(day.weekday())
        if not kind: continue
        n = copy.deepcopy(kinds[kind][i % len(kinds[kind])]); n["date"] = day.isoformat(); n["id"] = f"{kind}_role-{day}"
        n["songs"] = [copy.deepcopy(pool[(i * 3 + j) % len(pool)]) for j in range(5)]
        sv.append(n); i += 1
    # A row's cover is the small one, as Sanity's CDN sends it (160), and the page's the big one.
    def small(o):
        if isinstance(o, dict):
            if o.get("cover"): o["cover"] = o["cover"].replace("/img/cover", "/img/t-cover")
            for v in o.values(): small(v)
        elif isinstance(o, list):
            for v in o: small(v)
    small(data)
    return data
