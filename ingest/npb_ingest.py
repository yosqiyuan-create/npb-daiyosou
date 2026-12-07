#!/usr/bin/env python3
"""NPB大予想 by Urushihara — 取り込み役（常駐マシン側）

スポーツナビ（baseball.yahoo.co.jp）の公開ページを読み、その日の
対戦カード・予告先発・スタメン・試合結果（個人成績）を data/feed.json にまとめる。
天気は Open-Meteo（無料・キー不要）から取る。書き出した後は git push して
GitHub Pages の PWA が同じ場所から読めるようにする。

Python 3.9 以上の標準機能だけで動く。追加インストール・有料 API は使わない。

使い方（詳しくは README）:
  python3 ingest/npb_ingest.py run                 今日の分を取り込んで push
  python3 ingest/npb_ingest.py run --no-push       push しない
  python3 ingest/npb_ingest.py run --date 2026-04-01
  python3 ingest/npb_ingest.py sample --stage 1    サンプル（対戦と予告先発）
  python3 ingest/npb_ingest.py sample --stage 2    サンプル（スタメンまで）
  python3 ingest/npb_ingest.py sample --stage 3    サンプル（試合結果まで）
  python3 ingest/npb_ingest.py sample --reset      サンプルを消して空に戻す
  python3 ingest/npb_ingest.py dump <URL>          ページを保存して読み取り結果を表示（点検用）
"""
import argparse
import datetime as dt
import html
import json
import os
import random
import re
import subprocess
import sys
import time
import traceback
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser

VERSION = "1.0.0"
FORMAT_NAME = "npb-daiyosou-feed"
FORMAT_VERSION = 1
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "data")
FEED_PATH = os.path.join(DATA_DIR, "feed.json")
STADIUMS_PATH = os.path.join(DATA_DIR, "stadiums.json")
SAMPLE_PLAYERS_PATH = os.path.join(DATA_DIR, "sample-players.json")
STATE_PATH = os.path.join(ROOT, "ingest", ".state.json")
LOG_DIR = os.path.join(ROOT, "logs")
KEEP_DAYS = 14
JST = dt.timezone(dt.timedelta(hours=9))

BASE = "https://baseball.yahoo.co.jp"
SCHEDULE_URL = BASE + "/npb/schedule/?date={date}"
GAME_TOP_URL = BASE + "/npb/game/{gid}/top"
GAME_STATS_URL = BASE + "/npb/game/{gid}/stats"
WEATHER_URL = ("https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}"
               "&hourly=temperature_2m,precipitation_probability,precipitation,wind_speed_10m,wind_direction_10m"
               "&wind_speed_unit=ms&timezone=Asia%2FTokyo&start_date={date}&end_date={date}")
USER_AGENT = "Mozilla/5.0 (compatible; npb-daiyosou/1.0; personal use)"
REQUEST_GAP_SEC = 2.0
MAX_REQUESTS = 40

# 12球団（表示名 → ページに出る別名）。最初の別名が表示名。
TEAMS = {
    "阪神": ["阪神", "タイガース"],
    "巨人": ["巨人", "読売", "ジャイアンツ"],
    "DeNA": ["DeNA", "ＤｅＮＡ", "ベイスターズ"],
    "広島": ["広島", "カープ"],
    "ヤクルト": ["ヤクルト", "スワローズ"],
    "中日": ["中日", "ドラゴンズ"],
    "ソフトバンク": ["ソフトバンク", "ホークス"],
    "日本ハム": ["日本ハム", "日ハム", "ファイターズ"],
    "オリックス": ["オリックス", "バファローズ"],
    "楽天": ["楽天", "イーグルス"],
    "西武": ["西武", "ライオンズ"],
    "ロッテ": ["ロッテ", "マリーンズ"],
}
# スポーツナビのチーム番号（/npb/teams/N/）
TEAM_IDS = {"1": "巨人", "2": "ヤクルト", "3": "DeNA", "4": "中日", "5": "阪神", "6": "広島",
            "7": "西武", "8": "日本ハム", "9": "ロッテ", "11": "オリックス", "12": "ソフトバンク", "376": "楽天"}


# ---------------------------------------------------------------- 小道具
def now_jst():
    return dt.datetime.now(JST)


def iso_now():
    return now_jst().isoformat(timespec="seconds")


def norm_name(s):
    import unicodedata
    return re.sub(r"[\s　]+", "", unicodedata.normalize("NFKC", s or ""))


def team_of(text):
    """文字列に含まれる球団を表示名で返す（無ければ None）。長い別名から当てる。"""
    if not text:
        return None
    import unicodedata
    t = unicodedata.normalize("NFKC", text)
    best = None
    best_pos = None
    for name, aliases in TEAMS.items():
        for a in aliases:
            a2 = unicodedata.normalize("NFKC", a)
            p = t.rfind(a2)
            if p >= 0 and (best_pos is None or p + len(a2) > best_pos):
                best, best_pos = name, p + len(a2)
    return best


def to_int(s):
    s = (s or "").strip()
    m = re.match(r"^-?\d+$", s)
    return int(s) if m else 0


def parse_ip(s):
    """投球回 '5', '5 1/3', '2/3', '5.1' → 回（小数）"""
    s = (s or "").strip().replace("　", " ")
    if not s or s in ("-", "－"):
        return 0.0
    m = re.match(r"^(\d+)?\s*(?:(\d)/3)?$", s)
    if m and (m.group(1) or m.group(2)):
        return int(m.group(1) or 0) + int(m.group(2) or 0) / 3.0
    m = re.match(r"^(\d+)\.(\d)$", s)
    if m:
        return int(m.group(1)) + int(m.group(2)) / 3.0
    return 0.0


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return default


def save_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
        f.write("\n")
    os.replace(tmp, path)


def log(msg):
    os.makedirs(LOG_DIR, exist_ok=True)
    line = "[" + iso_now() + "] " + msg
    print(line)
    with open(os.path.join(LOG_DIR, "ingest.log"), "a", encoding="utf-8") as f:
        f.write(line + "\n")


# ---------------------------------------------------------------- 取得
class Fetcher:
    def __init__(self):
        self.count = 0
        self.last = 0.0

    def get(self, url, as_json=False):
        if self.count >= MAX_REQUESTS:
            raise RuntimeError("1回の取り込みで読むページ数の上限（%d）に達しました: %s" % (MAX_REQUESTS, url))
        wait = REQUEST_GAP_SEC - (time.time() - self.last)
        if wait > 0:
            time.sleep(wait)
        self.count += 1
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "ja"})
        try:
            with urllib.request.urlopen(req, timeout=30) as res:
                body = res.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8", errors="replace")[:2000]
            except Exception:
                pass
            raise RuntimeError("HTTP %s: %s\n%s" % (e.code, url, detail))
        finally:
            self.last = time.time()
        return json.loads(body) if as_json else body


# ---------------------------------------------------------------- HTML の読み取り
class PageParser(HTMLParser):
    """表（table）を見出し・行・リンクごとに集める。表の直前の文字列（context）も持つ。"""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.title = ""
        self._in_title = False
        self.texts = []          # 文書順の文字列
        self.links = []          # (href, text)
        self.tables = []
        self._stack = []         # 入れ子の表
        self._cell = None
        self._row = None
        self._link = None
        self._ctx = []
        self._skip = 0

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag in ("script", "style", "noscript"):
            self._skip += 1
        elif tag == "title":
            self._in_title = True
        elif tag == "table":
            self._stack.append({"rows": [], "context": " ".join(self._ctx)[-300:], "caption": ""})
            self._ctx = []
        elif tag == "tr" and self._stack:
            self._row = []
        elif tag in ("td", "th") and self._stack:
            self._cell = {"text": "", "links": [], "th": tag == "th"}
        elif tag == "a":
            self._link = {"href": a.get("href", ""), "text": ""}
        elif tag == "br" and self._cell is not None:
            self._cell["text"] += " "

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript"):
            self._skip = max(0, self._skip - 1)
        elif tag == "title":
            self._in_title = False
        elif tag == "a" and self._link is not None:
            self._link["text"] = self._link["text"].strip()
            self.links.append((self._link["href"], self._link["text"]))
            if self._cell is not None:
                self._cell["links"].append(self._link)
            self._link = None
        elif tag in ("td", "th") and self._cell is not None:
            self._cell["text"] = re.sub(r"\s+", " ", self._cell["text"]).strip()
            if self._row is not None:
                self._row.append(self._cell)
            self._cell = None
        elif tag == "tr" and self._row is not None and self._stack:
            if self._row:
                self._stack[-1]["rows"].append(self._row)
            self._row = None
        elif tag == "table" and self._stack:
            t = self._stack.pop()
            self.tables.append(t)
            self._ctx = []

    def handle_data(self, data):
        if self._skip:
            return
        if self._in_title:
            self.title += data
        s = data.strip()
        if self._link is not None:
            self._link["text"] += data
        if self._cell is not None:
            self._cell["text"] += data
            return
        if s:
            self.texts.append(s)
            self._ctx.append(s)
            if self._stack:
                self._stack[-1]["caption"] += " " + s


def parse_html(text):
    p = PageParser()
    p.feed(text)
    p.close()
    for t in p.tables:
        t["header"] = []
        for i, r in enumerate(t["rows"]):
            if any(c["th"] for c in r) or i == 0:
                t["header"] = [c["text"] for c in r]
                t["header_row"] = i
                break
    return p


def player_id_of(cell):
    for l in cell.get("links", []):
        m = re.search(r"/npb/player/(\d+)", l["href"])
        if m:
            return m.group(1)
    return None


def col(header, *names):
    for n in names:
        for i, h in enumerate(header):
            if h.replace(" ", "") == n:
                return i
    for n in names:
        for i, h in enumerate(header):
            if n in h:
                return i
    return None


def data_rows(t):
    start = t.get("header_row", 0) + 1
    return t["rows"][start:]


def parse_schedule(text, date):
    """日程ページから試合番号を文書順に返す。"""
    p = parse_html(text)
    ids = []
    for href, _ in p.links:
        m = re.search(r"/npb/game/(\d+)/", href)
        if m and m.group(1) not in ids:
            ids.append(m.group(1))
    return ids


KIND_WORDS = [("オープン戦", "オープン戦"), ("練習試合", "練習試合"), ("交流戦", "交流戦"),
              ("クライマックス", "CS"), ("日本シリーズ", "日本シリーズ"), ("オールスター", "オールスター")]


def parse_game_top(text, gid, year):
    """試合ページ（top）を読む。対戦・日時・球場・状態・予告先発／先発・スタメン・スコア。"""
    p = parse_html(text)
    alltext = " ".join(p.texts)
    g = {"id": gid, "source": GAME_TOP_URL.format(gid=gid)}

    # 対戦（ホーム vs ビジター）。タイトルの「A vs. B」を最優先。
    home = away = None
    m = re.search(r"(\S+?)\s*(?:vs\.?|VS\.?|対)\s*(\S+)", p.title)
    if m:
        home, away = team_of(m.group(1)), team_of(m.group(2))
    if not (home and away):
        seen = []
        for href, _ in p.links:
            mm = re.search(r"/npb/teams/(\d+)/", href)
            if mm and TEAM_IDS.get(mm.group(1)) and TEAM_IDS[mm.group(1)] not in seen:
                seen.append(TEAM_IDS[mm.group(1)])
        if len(seen) >= 2:
            home, away = seen[0], seen[1]
    g["home"], g["away"] = home, away

    # 日時・球場「2月8日（日） 13:00 名護」
    m = re.search(r"(\d{1,2})月(\d{1,2})日\s*[（(][^）)]*[）)]\s*(\d{1,2}:\d{2})?\s*([^\s0-9][^\s]*)?", alltext)
    if m:
        g["date"] = "%04d-%02d-%02d" % (year, int(m.group(1)), int(m.group(2)))
        g["time"] = m.group(3) or ""
        g["stadiumText"] = m.group(4) or ""

    # 種類
    g["kind"] = "公式戦"
    for w, k in KIND_WORDS:
        if w in p.title or w in alltext[:600]:
            g["kind"] = k
            break

    # 状態
    status = "scheduled"
    if re.search(r"中止|ノーゲーム", alltext[:2000]):
        status = "canceled"
    elif "試合終了" in alltext:
        status = "final"
    elif re.search(r"\d+回[表裏]|試合中", alltext[:2000]):
        status = "live"
    g["status"] = status

    # スコア（回ごとの表：見出しに「計」）
    for t in p.tables:
        hd = t["header"]
        ci = col(hd, "計")
        if ci is None or col(hd, "1") is None:
            continue
        for r in data_rows(t):
            if not r:
                continue
            tm = team_of(r[0]["text"])
            if tm and ci < len(r) and re.match(r"^\d+$", r[ci]["text"]):
                if tm == home:
                    g["scoreHome"] = int(r[ci]["text"])
                elif tm == away:
                    g["scoreAway"] = int(r[ci]["text"])
        break

    # スタメン（打順｜位置｜選手名）と先発（投手｜位置｜選手名 で「先発」の行）
    lineups, starters = {}, {}
    cur_team = None  # 見出しの球団は、次の見出しまでの表に引き継ぐ
    for t in p.tables:
        hd = t["header"]
        side_team = team_of(t["context"][-80:]) or team_of(t["caption"]) or cur_team
        if side_team not in (home, away):
            side_team = None
        cur_team = side_team
        ni = col(hd, "選手名", "選手")
        if col(hd, "打順") is not None and ni is not None:
            oi, pi_, bi = col(hd, "打順"), col(hd, "位置"), col(hd, "打")
            rows = []
            for r in data_rows(t):
                if len(r) <= ni:
                    continue
                o = re.sub(r"\D", "", r[oi]["text"]) if oi is not None and oi < len(r) else ""
                if not o:
                    continue
                rows.append({"order": int(o), "pos": r[pi_]["text"] if pi_ is not None and pi_ < len(r) else "",
                             "name": r[ni]["text"], "yahooId": player_id_of(r[ni]),
                             "hand": r[bi]["text"] if bi is not None and bi < len(r) and bi != ni else ""})
            if rows and side_team:
                lineups.setdefault(side_team, rows[:9])
        elif col(hd, "投手") is not None and ni is not None:
            for r in data_rows(t):
                if len(r) <= ni:
                    continue
                if "先発" in " ".join(c["text"] for c in r[:ni]):
                    if side_team:
                        starters.setdefault(side_team, {"name": r[ni]["text"], "yahooId": player_id_of(r[ni])})
                    break

    # 予告先発（試合前）。「予告先発」の後に出る選手リンクを、ホーム→ビジターの順で受け取る。
    if len(starters) < 2 and "予告先発" in alltext:
        idx = None
        names = []
        for i, (href, txt) in enumerate(p.links):
            if idx is None and "予告先発" in txt:
                idx = i
        cand = p.links[idx + 1:] if idx is not None else p.links
        # 本文中の「予告先発」の後ろにあるリンクを優先
        pos_text = alltext.find("予告先発")
        for href, txt in cand:
            mm = re.search(r"/npb/player/(\d+)", href)
            if mm and txt and alltext.find(txt, pos_text) >= 0:
                names.append({"name": txt, "yahooId": mm.group(1)})
            if len(names) >= 2:
                break
        if len(names) == 2:
            starters.setdefault(home, names[0])
            starters.setdefault(away, names[1])

    g["starters"] = {"home": starters.get(home), "away": starters.get(away)}
    g["lineups"] = {"home": lineups.get(home), "away": lineups.get(away)}
    return g


DECISION_RE = re.compile(r"[（(]?\s*(勝|敗|S|Ｓ|H|Ｈ)\s*[）)]?")


def parse_box(text, home, away, known):
    """個人成績ページ（stats）を読む。known = {team: set(norm_name)} はスタメン等の既知の名前（チーム割り当て用）。"""
    p = parse_html(text)
    bats, pits = [], []
    for t in p.tables:
        hd = t["header"]
        ni = col(hd, "選手名", "選手")
        if ni is None:
            continue
        if col(hd, "打数") is not None and col(hd, "安打") is not None:
            bats.append(t)
        elif col(hd, "投球回") is not None:
            pits.append(t)

    def assign(tables):
        out = []
        for idx, t in enumerate(tables):
            hd = t["header"]
            ni = col(hd, "選手名", "選手")
            names = [norm_name(r[ni]["text"]) for r in data_rows(t) if len(r) > ni]
            score = {home: 0, away: 0}
            ctx_team = team_of(t["context"][-120:])
            if ctx_team in score:
                score[ctx_team] += 10
            for tm in (home, away):
                score[tm] += len(set(names) & known.get(tm, set()))
            if score[home] == score[away]:
                tm = away if idx % 2 == 0 else home
            else:
                tm = home if score[home] > score[away] else away
            out.append((tm, t))
        # 同じ側に2つ割り当たったら順番で振り直す
        if len(out) == 2 and out[0][0] == out[1][0]:
            out = [(away, out[0][1]), (home, out[1][1])]
        return out

    box = {"home": {"batters": [], "pitchers": []}, "away": {"batters": [], "pitchers": []}}
    for tm, t in assign(bats):
        side = "home" if tm == home else "away"
        hd = t["header"]
        ni = col(hd, "選手名", "選手")
        c = {k: col(hd, k) for k in ("位置", "打数", "得点", "安打", "打点", "三振", "四球", "死球", "犠打", "犠飛", "盗塁", "本塁打")}
        for r in data_rows(t):
            if len(r) <= ni:
                continue
            name = r[ni]["text"]
            if not name or name in ("計", "合計", "チーム計"):
                continue
            g = lambda k: to_int(r[c[k]]["text"]) if c[k] is not None and c[k] < len(r) else 0
            box[side]["batters"].append({
                "name": name, "yahooId": player_id_of(r[ni]),
                "pos": r[c["位置"]]["text"] if c["位置"] is not None and c["位置"] < len(r) else "",
                "ab": g("打数"), "r": g("得点"), "h": g("安打"), "rbi": g("打点"), "so": g("三振"),
                "bb": g("四球"), "hbp": g("死球"), "sh": g("犠打"), "sf": g("犠飛"), "sb": g("盗塁"), "hr": g("本塁打")})
    for tm, t in assign(pits):
        side = "home" if tm == home else "away"
        hd = t["header"]
        ni = col(hd, "選手名", "選手")
        c = {k: col(hd, k) for k in ("投球回", "投球数", "打者", "被安打", "被本塁打", "奪三振", "与四球", "与死球", "失点", "自責点")}
        first = True
        for r in data_rows(t):
            if len(r) <= ni:
                continue
            raw = " ".join(x["text"] for x in r[:ni + 1])
            name = r[ni]["text"]
            if not name or name in ("計", "合計"):
                continue
            dec = ""
            mm = re.search(r"[（(]\s*(勝|敗|S|Ｓ|H|Ｈ)\s*[）)]", raw) or re.match(r"^\s*(勝|敗|S|H)\s", raw)
            if mm:
                dec = {"Ｓ": "S", "Ｈ": "H"}.get(mm.group(1), mm.group(1))
                name = re.sub(r"[（(]\s*(勝|敗|S|Ｓ|H|Ｈ)\s*[）)]", "", name).strip()
            g = lambda k: to_int(r[c[k]]["text"]) if c[k] is not None and c[k] < len(r) else 0
            box[side]["pitchers"].append({
                "name": name, "yahooId": player_id_of(r[ni]), "start": first, "decision": dec,
                "ip": round(parse_ip(r[c["投球回"]]["text"]) if c["投球回"] is not None else 0, 4),
                "np": g("投球数"), "bf": g("打者"), "h": g("被安打"), "hr": g("被本塁打"), "so": g("奪三振"),
                "bb": g("与四球"), "hbp": g("与死球"), "r": g("失点"), "er": g("自責点")})
            first = False
    return box


# ---------------------------------------------------------------- 球場・天気
def load_stadiums():
    return load_json(STADIUMS_PATH, {"stadiums": []}).get("stadiums", [])


def stadium_of(text, stadiums):
    for s in stadiums:
        for m in s.get("match", []):
            if m and text and m in text:
                return s
    return None


def fetch_weather(fetcher, st, date, time_s):
    if not st or st.get("dome"):
        return None
    url = WEATHER_URL.format(lat=st["lat"], lon=st["lon"], date=date)
    data = fetcher.get(url, as_json=True)
    hrs = data.get("hourly", {})
    times = hrs.get("time", [])
    hour = int((time_s or "18:00").split(":")[0])
    key = "%sT%02d:00" % (date, hour)
    i = times.index(key) if key in times else (len(times) // 2 if times else None)
    if i is None:
        return None
    pick = lambda k: (hrs.get(k) or [None] * (i + 1))[i]
    # 試合の3時間の雨量の最大
    rain = [x for x in (hrs.get("precipitation") or [])[i:i + 3] if x is not None]
    return {"at": times[i], "temp": pick("temperature_2m"), "windSpeed": pick("wind_speed_10m"),
            "windDir": pick("wind_direction_10m"), "precipProb": pick("precipitation_probability"),
            "precip": max(rain) if rain else pick("precipitation"), "source": "Open-Meteo"}


# ---------------------------------------------------------------- フィード
def empty_feed():
    return {"formatName": FORMAT_NAME, "formatVersion": FORMAT_VERSION, "ingestVersion": VERSION,
            "generatedAt": iso_now(), "sample": False, "days": {}, "lastRun": None}


def load_feed():
    f = load_json(FEED_PATH, None)
    if not f or f.get("formatName") != FORMAT_NAME:
        return empty_feed()
    return f


def prune(feed, today):
    cut = (dt.date.fromisoformat(today) - dt.timedelta(days=KEEP_DAYS)).isoformat()
    feed["days"] = {d: v for d, v in feed["days"].items() if d >= cut}


def merge_game(old, new):
    if not old:
        return new
    out = dict(old)
    for k, v in new.items():
        if v is None:
            continue
        if isinstance(v, dict) and k in ("starters", "lineups"):
            cur = dict(out.get(k) or {})
            for side, val in v.items():
                if val:
                    cur[side] = val
            out[k] = cur
        else:
            out[k] = v
    return out


def write_feed(feed, errors, fetched, mode):
    feed["generatedAt"] = iso_now()
    feed["ingestVersion"] = VERSION
    feed["lastRun"] = {"at": feed["generatedAt"], "mode": mode, "fetched": fetched, "errors": errors}
    save_json(FEED_PATH, feed)


def git_push(message):
    def run(*args):
        r = subprocess.run(["git", "-C", ROOT] + list(args), capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError("git %s に失敗しました\n%s%s" % (" ".join(args), r.stdout, r.stderr))
        return r.stdout
    run("add", "data/feed.json")
    if not run("status", "--porcelain", "data/feed.json").strip():
        log("feed.json に変化なし（push しません）")
        return
    run("commit", "-m", message, "--", "data/feed.json")
    run("pull", "--rebase", "--autostash")
    run("push")
    log("push しました")


# ---------------------------------------------------------------- 本番の取り込み
def cmd_run(args):
    today = args.date or now_jst().date().isoformat()
    year = int(today[:4])
    feed = load_feed()
    if feed.get("sample"):
        feed = empty_feed()
    state = load_json(STATE_PATH, {"gameDates": {}})
    stadiums = load_stadiums()
    fetcher = Fetcher()
    errors = []

    def err(where, e):
        text = "%s\n%s" % (where, "".join(traceback.format_exception(type(e), e, e.__traceback__)))
        errors.append(text)
        log("エラー: " + text)

    # 対象日：今日＋（前日で終わっていない試合があれば前日も）
    dates = [today]
    yest = (dt.date.fromisoformat(today) - dt.timedelta(days=1)).isoformat()
    yday = feed["days"].get(yest)
    if yday and any(g.get("status") not in ("final", "canceled") for g in yday.get("games", [])):
        dates.insert(0, yest)

    for date in dates:
        day = feed["days"].setdefault(date, {"games": []})
        by_id = {g["id"]: g for g in day["games"]}
        ids = [g["id"] for g in day["games"]]
        if date == today or not ids:
            try:
                ids_found = parse_schedule(fetcher.get(SCHEDULE_URL.format(date=date)), date)
                # 他の日の試合番号はページを読んでから捨てる（日付を覚えて次回は読まない）
                for gid in ids_found:
                    if state["gameDates"].get(gid, date) == date and gid not in ids:
                        ids.append(gid)
            except Exception as e:
                err("日程の取得 %s" % date, e)
        for gid in ids[:16]:
            old = by_id.get(gid)
            if old and old.get("status") in ("final", "canceled") and old.get("box"):
                continue
            try:
                g = parse_game_top(fetcher.get(GAME_TOP_URL.format(gid=gid)), gid, year)
            except Exception as e:
                err("試合ページの取得 %s" % gid, e)
                continue
            if g.get("date"):
                state["gameDates"][gid] = g["date"]
                if g["date"] != date:
                    continue
            if not (g.get("home") and g.get("away")):
                errors.append("試合 %s の対戦チームを読み取れませんでした（%s）" % (gid, g["source"]))
                continue
            st = stadium_of(g.get("stadiumText", ""), stadiums)
            g["stadium"] = st["key"] if st else None
            g["date"] = date
            g = merge_game(old, g)
            if g["status"] == "final" and not g.get("box"):
                known = {}
                for side in ("home", "away"):
                    s = set()
                    for x in (g.get("lineups") or {}).get(side) or []:
                        s.add(norm_name(x["name"]))
                    if (g.get("starters") or {}).get(side):
                        s.add(norm_name(g["starters"][side]["name"]))
                    known[g[side]] = s
                try:
                    g["box"] = parse_box(fetcher.get(GAME_STATS_URL.format(gid=gid)), g["home"], g["away"], known)
                except Exception as e:
                    err("個人成績の取得 %s" % gid, e)
            if g["status"] in ("scheduled", "live") and st and not st.get("dome"):
                try:
                    g["weather"] = fetch_weather(fetcher, st, date, g.get("time"))
                except Exception as e:
                    err("天気の取得 %s %s" % (gid, st["name"]), e)
            g["updatedAt"] = iso_now()
            by_id[gid] = g
        day["games"] = [by_id[i] for i in ids if i in by_id]

    prune(feed, today)
    feed["sample"] = False
    write_feed(feed, errors, fetcher.count, "run")
    save_json(STATE_PATH, state)
    n = sum(len(feed["days"].get(d, {}).get("games", [])) for d in dates)
    log("取り込み完了 %s：%d試合、読んだページ %d、エラー %d" % (",".join(dates), n, fetcher.count, len(errors)))
    if not args.no_push:
        try:
            git_push("data: %s 取り込み" % today)
        except Exception as e:
            log("エラー: " + str(e))
            return 1
    return 0


# ---------------------------------------------------------------- サンプル
def cmd_sample(args):
    if args.reset:
        feed = empty_feed()
        write_feed(feed, [], 0, "sample-reset")
        log("サンプルを消して空のフィードにしました")
        return push_if(args, "data: サンプルを消去")
    date = args.date or now_jst().date().isoformat()
    sp = load_json(SAMPLE_PLAYERS_PATH, None)
    if not sp:
        raise SystemExit("data/sample-players.json がありません")
    stadiums = {s["key"]: s for s in load_stadiums()}
    rnd = random.Random(date)
    by_team = {}
    for p in sp["players"]:
        by_team.setdefault(p["team"], []).append(p)
    cards = [("阪神", "巨人", "koshien", "18:00"), ("DeNA", "ヤクルト", "yokohama", "18:00"), ("中日", "広島", "vantelin", "18:00"),
             ("ロッテ", "ソフトバンク", "zozo", "18:00"), ("日本ハム", "楽天", "escon", "18:00"), ("西武", "オリックス", "belluna", "18:00")]
    games = []
    for i, (home, away, stk, tm) in enumerate(cards):
        gid = "S%s%02d" % (date.replace("-", ""), i + 1)
        g = {"id": gid, "date": date, "time": tm, "home": home, "away": away, "kind": "公式戦",
             "stadium": stk, "stadiumText": stadiums.get(stk, {}).get("name", ""), "status": "scheduled",
             "source": "sample", "updatedAt": iso_now()}
        sts = {}
        for side, team in (("home", home), ("away", away)):
            rot = [p for p in by_team.get(team, []) if p["role"] == "先発"]
            sts[side] = {"name": rot[rnd.randrange(len(rot))]["name"], "yahooId": None} if rot else None
        g["starters"] = sts
        g["lineups"] = {"home": None, "away": None}
        if not stadiums.get(stk, {}).get("dome"):
            g["weather"] = {"at": date + "T18:00", "temp": 21.5, "windSpeed": 4.0 if stk == "zozo" else 2.5,
                            "windDir": 250, "precipProb": 20, "precip": 0.0, "source": "sample"}
        if args.stage >= 2:
            for side, team in (("home", home), ("away", away)):
                bats = [p for p in by_team.get(team, []) if p["role"] == "野手"][:9]
                rnd.shuffle(bats)
                pos = ["中", "二", "右", "一", "左", "三", "捕", "遊", "指"]
                g["lineups"][side] = [{"order": k + 1, "pos": pos[k], "name": p["name"], "yahooId": None, "hand": "右"}
                                      for k, p in enumerate(bats)]
        if args.stage >= 3:
            g["status"] = "final"
            g["box"] = {}
            for side, team in (("home", home), ("away", away)):
                opp = away if side == "home" else home
                lines = []
                runs = 0
                for x in g["lineups"][side]:
                    ab = rnd.choice([3, 4, 4, 4, 5])
                    h = sum(1 for _ in range(ab) if rnd.random() < 0.25)
                    hr = 1 if h and rnd.random() < 0.12 else 0
                    bb = 1 if rnd.random() < 0.10 else 0
                    r = min(h + bb, 1 if rnd.random() < 0.35 else 0) + hr
                    runs += r
                    lines.append({"name": x["name"], "yahooId": None, "pos": x["pos"], "ab": ab, "r": r, "h": h,
                                  "rbi": 0, "so": rnd.randint(0, 2), "bb": bb, "hbp": 0, "sh": 0, "sf": 0,
                                  "sb": 1 if rnd.random() < 0.05 else 0, "hr": hr})
                for k in range(runs):
                    lines[rnd.randrange(len(lines))]["rbi"] += 1
                g["box"][side] = {"batters": lines, "pitchers": []}
                g["score" + side.capitalize()] = runs
            for side, team in (("home", home), ("away", away)):
                opp_runs = g["scoreAway"] if side == "home" else g["scoreHome"]
                pen = [p for p in by_team.get(team, []) if p["role"] in ("中継ぎ", "抑え")]
                st_ip = rnd.choice([5.0, 6.0, 6 + 1 / 3, 7.0])
                er1 = min(opp_runs, rnd.randint(0, opp_runs))
                ps = [{"name": g["starters"][side]["name"], "yahooId": None, "start": True, "decision": "",
                       "ip": round(st_ip, 4), "np": 95, "bf": 25, "h": 6, "hr": 0, "so": 5, "bb": 2, "hbp": 0,
                       "r": er1, "er": er1}]
                rest = 9 - st_ip
                rem = opp_runs - er1
                for j, rp in enumerate(pen[:2]):
                    ip = rest if j == 1 else min(1.0, rest)
                    er = rem if j == 1 else 0
                    ps.append({"name": rp["name"], "yahooId": None, "start": False, "decision": "", "ip": round(ip, 4),
                               "np": 15, "bf": 4, "h": 1, "hr": 0, "so": 1, "bb": 0, "hbp": 0, "r": er, "er": er})
                g["box"][side]["pitchers"] = ps
            if g["scoreHome"] == g["scoreAway"]:
                g["scoreHome"] += 1
                g["box"]["home"]["batters"][0]["r"] += 1
                g["box"]["home"]["batters"][0]["rbi"] += 1
                g["box"]["away"]["pitchers"][-1]["r"] += 1
                g["box"]["away"]["pitchers"][-1]["er"] += 1
            win = "home" if g["scoreHome"] > g["scoreAway"] else "away"
            lose = "away" if win == "home" else "home"
            g["box"][win]["pitchers"][0]["decision"] = "勝"
            g["box"][lose]["pitchers"][0]["decision"] = "敗"
        games.append(g)
    feed = load_feed()
    if not feed.get("sample"):
        feed = empty_feed()
    feed["sample"] = True
    feed["days"][date] = {"games": games}
    write_feed(feed, [], 0, "sample-stage%d" % args.stage)
    log("サンプル（段階%d）を %s に書き出しました：%d試合" % (args.stage, date, len(games)))
    return push_if(args, "data: サンプル 段階%d" % args.stage)


def push_if(args, msg):
    if args.no_push:
        return 0
    try:
        git_push(msg)
    except Exception as e:
        log("エラー: " + str(e))
        return 1
    return 0


# ---------------------------------------------------------------- 点検
def cmd_dump(args):
    fetcher = Fetcher()
    text = fetcher.get(args.url)
    os.makedirs(LOG_DIR, exist_ok=True)
    path = os.path.join(LOG_DIR, "dump.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
    print("保存:", path)
    p = parse_html(text)
    print("タイトル:", p.title.strip())
    for i, t in enumerate(p.tables):
        print("表%d 見出し=%s 行数=%d 直前=%s" % (i, t["header"], len(t["rows"]), t["context"][-60:]))
    m = re.search(r"/npb/game/(\d+)/", args.url)
    if m and "/stats" in args.url:
        print(json.dumps(parse_box(text, "?", "?", {}), ensure_ascii=False, indent=1)[:4000])
    elif m:
        print(json.dumps(parse_game_top(text, m.group(1), now_jst().year), ensure_ascii=False, indent=1))
    elif "schedule" in args.url:
        print("試合番号:", parse_schedule(text, ""))
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description="NPB大予想 取り込み役 v" + VERSION)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--date")
    r.add_argument("--no-push", action="store_true")
    s = sub.add_parser("sample")
    s.add_argument("--stage", type=int, choices=[1, 2, 3], default=1)
    s.add_argument("--date")
    s.add_argument("--reset", action="store_true")
    s.add_argument("--no-push", action="store_true")
    d = sub.add_parser("dump")
    d.add_argument("url")
    args = ap.parse_args(argv)
    try:
        return {"run": cmd_run, "sample": cmd_sample, "dump": cmd_dump}[args.cmd](args)
    except SystemExit:
        raise
    except Exception as e:
        log("エラー（全文）:\n" + "".join(traceback.format_exception(type(e), e, e.__traceback__)))
        return 1


if __name__ == "__main__":
    sys.exit(main())
