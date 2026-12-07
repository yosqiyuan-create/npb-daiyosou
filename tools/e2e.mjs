// 画面の通し確認（Playwright）。リポジトリのルートで http-server -p 8765 -c-1 を立ててから node tools/e2e.mjs
import { chromium, devices } from 'playwright';
import { execFileSync } from 'node:child_process';
const BASE = 'http://127.0.0.1:8765/';
const ROOT = new URL('..', import.meta.url).pathname;
const sample = (args) => execFileSync('python3', [ROOT + 'ingest/npb_ingest.py', 'sample', '--no-push', '--date', '2026-04-01', ...args], { stdio: 'pipe' });
const shots = ROOT + 'tools/shots/';
const fail = (m) => { console.error('NG:', m); process.exitCode = 1; };
const ok = (c, m) => (c ? console.log('OK:', m) : fail(m));
const stateOf = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('npbdaiyosou.state')));

sample(['--reset']);
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'] });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto(BASE);
await page.waitForTimeout(800);
ok((await page.textContent('.byline')).includes('by Urushihara v1.0.0'), 'by Urushihara とバージョン');
ok(await page.isVisible('#btnUpdate'), '更新ボタン');

// 1. 選手を登録して能力が保存される
await page.click('[data-tab=players]');
await page.click('[data-act=newPlayer]');
await page.fill('[name=name]', 'テスト太郎');
await page.fill('[name="last.pa"]', '500');
await page.fill('[name="last.avg"]', '.300');
await page.fill('[name="last.obp"]', '.380');
await page.fill('[name="last.hr"]', '25');
await page.click('#playerForm button[type=submit]');
await page.reload(); await page.waitForTimeout(500);
await page.click('[data-tab=players]');
ok((await page.textContent('#view')).includes('テスト太郎'), '選手が保存されて再読み込み後も残る');
const tp = (await stateOf(page)).players.find((p) => p.name === 'テスト太郎');
ok(tp && tp.last.avg === 0.3 && tp.last.hr === 25, '能力（去年の成績）が保存される');
// 区分を変えると投手の欄になる
await page.click('[data-act=newPlayer]');
await page.selectOption('[name=role]', '先発');
ok(await page.isVisible('[name="last.era"]'), '区分を投手にすると投手の入力欄');
await page.fill('[name=name]', 'ミス');
await page.fill('[name="last.era"]', 'abc');
await page.click('#playerForm button[type=submit]');
ok(await page.isVisible('#errorPanel'), '数字でない入力はエラー全文表示');
await page.click('#errClose'); await page.click('#modalClose');

// サンプル選手
await page.click('[data-tab=settings]');
await page.click('[data-act=loadSample]');
await page.waitForTimeout(500);
ok((await page.textContent('#modalBody')).includes('追加 276'), 'サンプル選手 276人');
await page.click('#modalClose');

// 2. 相性を登録
await page.click('[data-tab=players]');
await page.click('[data-act=matchups]');
await page.click('[data-act=newMatchup]');
await page.selectOption('[name=batterId]', { label: '阪神 テスト太郎' });
await page.selectOption('[name=pitcherId]', { label: '巨人 巨人先発1' });
await page.fill('[name="m.pa"]', '12'); await page.fill('[name="m.ab"]', '10'); await page.fill('[name="m.h"]', '5'); await page.fill('[name="m.hr"]', '2'); await page.fill('[name="m.bb"]', '2');
await page.click('#matchupForm button[type=submit]');
ok((await page.textContent('#modalBody')).includes('テスト太郎'), '相性が登録できる');
ok((await stateOf(page)).matchups.length === 379, '相性 379件（サンプル378＋1）');
await page.click('#modalClose');

// 3. 対戦と予告先発 → 仮予想
sample(['--stage', '1']);
await page.click('#btnUpdate'); await page.waitForTimeout(1500);
await page.click('[data-tab=today]');
const v1 = await page.textContent('#view');
ok(v1.includes('阪神') && (await page.$$('.tag.prov')).length >= 6, '仮予想が6試合出る');
ok(await page.isVisible('.game.big'), '阪神戦が先頭に大きく');
await page.screenshot({ path: shots + '1-provisional.png', fullPage: true });
ok(Object.values((await stateOf(page)).preds).every((p) => p.phase === 'provisional'), '予想は仮');

// 4. スタメン → 最終予想
sample(['--stage', '2']);
await page.click('#btnUpdate'); await page.waitForTimeout(1500);
ok((await page.$$('.tag.final')).length >= 6, '最終予想に変わる');
ok(Object.values((await stateOf(page)).preds).every((p) => p.phase === 'final' && p.provisional), '予想は最終（仮の予想も残る）');
await page.click('.game.big'); await page.waitForTimeout(300);
ok((await page.textContent('#modalBody')).includes('スタメン'), '内訳にスタメン');
await page.screenshot({ path: shots + '2-detail.png', fullPage: true });
await page.click('#modalClose');
await page.screenshot({ path: shots + '2-final.png', fullPage: true });

// 5. 結果 → 戦績と能力
const before = (await stateOf(page)).players.find((p) => p.name === '阪神野手1');
sample(['--stage', '3']);
await page.click('#btnUpdate'); await page.waitForTimeout(1500);
ok((await page.$$('.actual')).length >= 6, '結果が出る');
const after = (await stateOf(page)).players.find((p) => p.name === '阪神野手1');
ok(!before.season && after.season && after.season.g === 1 && after.recent.length === 1, '選手能力（今季成績）が更新される');
await page.screenshot({ path: shots + '3-result.png', fullPage: true });
await page.click('[data-tab=record]');
ok(/6試合中/.test(await page.textContent('#view')), '戦績が6試合');
await page.click('[data-act=rec][data-f=fav]');
ok(/1試合中/.test(await page.textContent('#view')), '阪神戦だけの戦績');
await page.screenshot({ path: shots + '4-record.png', fullPage: true });
await page.click('#btnUpdate'); await page.waitForTimeout(1500);
ok((await stateOf(page)).players.find((p) => p.name === '阪神野手1').season.g === 1, '同じ結果を二重に反映しない');
await page.click('[data-tab=players]');
await page.screenshot({ path: shots + '5-players.png', fullPage: true });
ok(errs.length === 0, 'ページのエラーなし ' + errs.join(' | '));
await browser.close();
sample(['--reset']);
