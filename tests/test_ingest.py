"""取り込み役の読み取りテスト（スポーツナビのページの形をまねた見本で確認）
python3 -m unittest discover -s tests
"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "ingest"))
import npb_ingest as ni  # noqa: E402

TOP_FINAL = """<html><head><title>2025年2月8日 日本ハム vs.阪神 - プロ野球 - スポーツナビ</title></head><body>
<nav><a href="/npb/teams/1/index">巨人</a></nav>
<div>練習試合</div><p>2月8日（日） 13:00 名護</p>
<a href="/npb/teams/8/index">日本ハム</a> 8 - 4 <a href="/npb/teams/5/index">阪神</a><p>試合終了</p>
<table><tr><th>チーム</th><th>1</th><th>2</th><th>計</th><th>安</th><th>失</th></tr>
<tr><td>阪神</td><td>0</td><td>1</td><td>4</td><td>8</td><td>2</td></tr>
<tr><td>日本ハム</td><td>2</td><td>0</td><td>8</td><td>12</td><td>0</td></tr></table>
<h2>スターティングメンバー</h2>
<h3>日本ハム</h3>
<table><tr><th>投手</th><th>位置</th><th>選手名</th><th>投</th></tr>
<tr><td>先発</td><td>投</td><td><a href="/npb/player/2050307/top">達 孝太</a></td><td>右</td></tr></table>
<table><tr><th>打順</th><th>位置</th><th>選手名</th><th>打</th></tr>
""" + "".join('<tr><td>%d</td><td>中</td><td><a href="/npb/player/90%d/top">日ハム打者%d</a></td><td>左</td></tr>' % (i, i, i) for i in range(1, 10)) + """</table>
<h3>阪神</h3>
<table><tr><th>投手</th><th>位置</th><th>選手名</th><th>投</th></tr>
<tr><td>先発</td><td>投</td><td><a href="/npb/player/111/top">茨木 秀俊</a></td><td>右</td></tr></table>
<table><tr><th>打順</th><th>位置</th><th>選手名</th><th>打</th></tr>
""" + "".join('<tr><td>%d</td><td>一</td><td><a href="/npb/player/80%d/top">阪神打者%d</a></td><td>左</td></tr>' % (i, i, i) for i in range(1, 10)) + """</table>
</body></html>"""

TOP_BEFORE = """<html><head><title>2026年4月1日 阪神 vs. 巨人 - スポーツナビ</title></head><body>
<p>4月1日（水） 18:00 甲子園</p><p>試合前</p>
<h2>予告先発</h2><div><a href="/npb/player/111/top">村上 頌樹</a></div><div><a href="/npb/player/222/top">戸郷 翔征</a></div>
</body></html>"""

STATS = """<html><body><h2>打撃成績</h2>
<table><tr><th>位置</th><th>選手名</th><th>打数</th><th>得点</th><th>安打</th><th>打点</th><th>三振</th><th>四球</th><th>死球</th><th>犠打</th><th>盗塁</th><th>失策</th><th>本塁打</th><th>1回</th></tr>
<tr><td>(一)</td><td><a href="/npb/player/801/top">阪神打者1</a></td><td>5</td><td>0</td><td>1</td><td>0</td><td>2</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td>空三振</td></tr>
<tr><td>(右)</td><td>阪神打者2</td><td>2</td><td>1</td><td>2</td><td>1</td><td>0</td><td>1</td><td>0</td><td>0</td><td>1</td><td>0</td><td>1</td><td></td></tr>
<tr><td></td><td>計</td><td>7</td><td>1</td><td>3</td><td>1</td><td>2</td><td>1</td><td>0</td><td>0</td><td>1</td><td>0</td><td>1</td><td></td></tr></table>
<table><tr><th>位置</th><th>選手名</th><th>打数</th><th>得点</th><th>安打</th><th>打点</th><th>三振</th><th>四球</th><th>死球</th><th>犠打</th><th>盗塁</th><th>失策</th><th>本塁打</th></tr>
<tr><td>(左中)</td><td>日ハム打者1</td><td>5</td><td>1</td><td>1</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td></tr></table>
<h2>投手成績</h2><h3>阪神タイガース</h3>
<table><tr><th>選手名</th><th>投球回</th><th>投球数</th><th>打者</th><th>被安打</th><th>被本塁打</th><th>奪三振</th><th>与四球</th><th>与死球</th><th>ボーク</th><th>失点</th><th>自責点</th></tr>
<tr><td>茨木 秀俊（敗）</td><td>5 2/3</td><td>32</td><td>9</td><td>1</td><td>0</td><td>0</td><td>2</td><td>0</td><td>0</td><td>3</td><td>2</td></tr>
<tr><td>門別 啓人</td><td>2</td><td>27</td><td>9</td><td>2</td><td>0</td><td>1</td><td>0</td><td>0</td><td>0</td><td>1</td><td>0</td></tr></table>
<h3>北海道日本ハムファイターズ</h3>
<table><tr><th>選手名</th><th>投球回</th><th>投球数</th><th>打者</th><th>被安打</th><th>被本塁打</th><th>奪三振</th><th>与四球</th><th>与死球</th><th>ボーク</th><th>失点</th><th>自責点</th></tr>
<tr><td>(勝) 達 孝太</td><td>1</td><td>11</td><td>4</td><td>1</td><td>0</td><td>2</td><td>0</td><td>0</td><td>0</td><td>0</td><td>0</td></tr></table>
</body></html>"""

SCHEDULE = """<html><body><a href="https://baseball.yahoo.co.jp/npb/game/2021041156/index">試合終了</a>
<a href="/npb/game/2021041157/top">見どころ</a><a href="/npb/game/2021041156/index">8-4</a></body></html>"""


class TestParse(unittest.TestCase):
    def test_top_final(self):
        g = ni.parse_game_top(TOP_FINAL, "2021041156", 2025)
        self.assertEqual((g["home"], g["away"]), ("日本ハム", "阪神"))
        self.assertEqual((g["date"], g["time"], g["stadiumText"]), ("2025-02-08", "13:00", "名護"))
        self.assertEqual(g["status"], "final")
        self.assertEqual(g["kind"], "練習試合")
        self.assertEqual((g["scoreHome"], g["scoreAway"]), (8, 4))
        self.assertEqual(g["starters"]["home"]["name"], "達 孝太")
        self.assertEqual(g["starters"]["away"]["yahooId"], "111")
        self.assertEqual(len(g["lineups"]["home"]), 9)
        self.assertEqual(g["lineups"]["away"][0]["name"], "阪神打者1")

    def test_top_before(self):
        g = ni.parse_game_top(TOP_BEFORE, "1", 2026)
        self.assertEqual((g["home"], g["away"], g["status"]), ("阪神", "巨人", "scheduled"))
        self.assertEqual(g["starters"]["home"]["name"], "村上 頌樹")
        self.assertEqual(g["starters"]["away"]["name"], "戸郷 翔征")
        self.assertIsNone(g["lineups"]["home"])
        self.assertEqual(ni.stadium_of(g["stadiumText"], ni.load_stadiums())["key"], "koshien")

    def test_box(self):
        known = {"阪神": {ni.norm_name("阪神打者1")}, "日本ハム": {ni.norm_name("日ハム打者1")}}
        b = ni.parse_box(STATS, "日本ハム", "阪神", known)
        self.assertEqual(len(b["away"]["batters"]), 2)
        self.assertEqual(b["away"]["batters"][1]["hr"], 1)
        self.assertEqual(b["home"]["batters"][0]["name"], "日ハム打者1")
        p = b["away"]["pitchers"][0]
        self.assertEqual((p["name"], p["decision"], p["start"], p["er"]), ("茨木 秀俊", "敗", True, 2))
        self.assertAlmostEqual(p["ip"], 5 + 2 / 3, places=3)
        self.assertEqual(b["home"]["pitchers"][0]["decision"], "勝")
        self.assertEqual(b["home"]["pitchers"][0]["name"], "達 孝太")

    def test_schedule(self):
        self.assertEqual(ni.parse_schedule(SCHEDULE, ""), ["2021041156", "2021041157"])

    def test_helpers(self):
        self.assertEqual(ni.team_of("読売ジャイアンツ"), "巨人")
        self.assertEqual(ni.team_of("横浜DeNAベイスターズ"), "DeNA")
        self.assertAlmostEqual(ni.parse_ip("1/3"), 1 / 3)
        self.assertAlmostEqual(ni.parse_ip("6.2"), 6 + 2 / 3)


if __name__ == "__main__":
    unittest.main()
