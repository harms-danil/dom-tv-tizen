/* Каждая платформа (platform/<имя>/js/tv.js) отдаёт одинаковый набор Tv.* — на нём держится общий app.js. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const API = ['KEY', 'PLAY_KEYS', 'screensaver', 'launchYouTube', 'openBrowser', 'Player', 'exit', 'memory', 'storage', 'apps'];
const KEYS = ['LEFT', 'UP', 'RIGHT', 'DOWN', 'OK', 'BACK'];

for (const name of fs.readdirSync(path.join(ROOT, 'platform'))) {
  const file = path.join(ROOT, 'platform', name, 'js', 'tv.js');
  if (!fs.existsSync(file)) continue;
  test(`platform ${name}: Tv API`, () => {
    const ctx = { document: { getElementById: () => null } };   // без API телевизора, как в браузере
    vm.runInNewContext(fs.readFileSync(file, 'utf8'), ctx);
    const Tv = ctx.Tv;
    assert.ok(Tv, 'tv.js должен выставить Tv');
    assert.equal(Tv.NAME, name);
    for (const k of API) assert.ok(Tv[k] !== undefined, `нет Tv.${k}`);
    for (const k of KEYS) assert.equal(typeof Tv.KEY[k], 'number', `нет Tv.KEY.${k}`);
    assert.ok(Array.isArray(Tv.PLAY_KEYS));
    // без телевизора — «нет данных», а не исключение
    assert.equal(Tv.memory(), null);
    let st, apps; Tv.storage(v => { st = v; }); Tv.apps(v => { apps = v; });
    assert.equal(st, null); assert.equal(apps, null);
  });
  test(`platform ${name}: манифест и вставка в index.html`, () => {
    const files = fs.readdirSync(path.join(ROOT, 'platform', name));
    assert.ok(files.includes('config.xml') || files.includes('appinfo.json'), 'нет манифеста');
  });
}
test('index.html: есть место для вставки платформы', () => {
  assert.match(fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8'), /<!--platform-->/);
});
