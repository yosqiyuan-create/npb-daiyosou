#!/usr/bin/env python3
"""サンプル選手（架空）を data/sample-players.json に作る。第2段階で本データに置き換える。"""
import json
import os
import random

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEAMS = ["阪神", "巨人", "DeNA", "広島", "ヤクルト", "中日", "ソフトバンク", "日本ハム", "オリックス", "楽天", "西武", "ロッテ"]


def main():
    rnd = random.Random(20261207)
    players, matchups = [], []
    for t in TEAMS:
        for i in range(12):
            pa = rnd.randint(380, 600) if i < 9 else rnd.randint(120, 300)
            avg = round(rnd.uniform(0.220, 0.310), 3)
            obp = round(avg + rnd.uniform(0.045, 0.095), 3)
            hr = int(pa * rnd.uniform(0.005, 0.055))
            players.append({"team": t, "name": "%s野手%d" % (t, i + 1), "role": "野手", "number": str(i + 1),
                            "last": {"g": int(pa / 4), "pa": pa, "avg": avg, "hr": hr,
                                     "rbi": int(hr * 2.2 + pa * 0.05), "obp": obp, "sb": rnd.randint(0, 25)}})
        for i in range(6):
            ip = round(rnd.uniform(100, 170), 1)
            players.append({"team": t, "name": "%s先発%d" % (t, i + 1), "role": "先発", "number": str(11 + i),
                            "last": {"g": int(ip / 6), "ip": ip, "era": round(rnd.uniform(1.9, 4.3), 2),
                                     "w": rnd.randint(4, 14), "l": rnd.randint(3, 10), "sv": 0, "hld": 0,
                                     "so": int(ip * rnd.uniform(0.6, 1.05))}})
        for i in range(5):
            closer = i == 0
            ip = round(rnd.uniform(40, 65), 1)
            players.append({"team": t, "name": "%s%s%d" % (t, "抑え" if closer else "中継ぎ", 1 if closer else i), "role": "抑え" if closer else "中継ぎ",
                            "number": str(40 + i),
                            "last": {"g": int(ip * 1.05), "ip": ip, "era": round(rnd.uniform(1.4, 4.0), 2),
                                     "w": rnd.randint(0, 5), "l": rnd.randint(0, 5), "sv": rnd.randint(20, 40) if closer else 0,
                                     "hld": 0 if closer else rnd.randint(5, 30), "so": int(ip * rnd.uniform(0.8, 1.2))}})
    # 相性：各チームの野手1〜9 × 相手チーム（同リーグ想定のペア）の先発1〜6 から一部
    pairs = [("阪神", "巨人"), ("DeNA", "ヤクルト"), ("中日", "広島"), ("ロッテ", "ソフトバンク"), ("日本ハム", "楽天"), ("西武", "オリックス")]
    for a, b in pairs:
        for bt, pt in ((a, b), (b, a)):
            for i in range(9):
                for j in range(6):
                    if rnd.random() < 0.6:
                        pa = rnd.randint(3, 14)
                        bb = 1 if rnd.random() < 0.15 else 0
                        ab = pa - bb
                        h = sum(1 for _ in range(ab) if rnd.random() < rnd.uniform(0.15, 0.38))
                        matchups.append({"batterTeam": bt, "batter": "%s野手%d" % (bt, i + 1),
                                         "pitcherTeam": pt, "pitcher": "%s先発%d" % (pt, j + 1),
                                         "pa": pa, "ab": ab, "h": h, "hr": 1 if h and rnd.random() < 0.15 else 0,
                                         "bb": bb, "so": rnd.randint(0, max(0, ab - h))})
    out = {"formatName": "npb-daiyosou-players", "formatVersion": 1, "sample": True, "season": 2026,
           "players": players, "matchups": matchups}
    with open(os.path.join(ROOT, "data", "sample-players.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    print(len(players), "players", len(matchups), "matchups")


if __name__ == "__main__":
    main()
