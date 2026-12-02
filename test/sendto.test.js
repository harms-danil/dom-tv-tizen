const test = require('node:test');
const assert = require('node:assert');
const SendTo = require('../src/js/sendto.js');

test('youtube forms', () => {
  for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1', 'https://youtu.be/dQw4w9WgXcQ', 'https://youtube.com/shorts/dQw4w9WgXcQ', 'https://m.youtube.com/watch?v=dQw4w9WgXcQ'])
    assert.equal(SendTo.youtubeId(u), 'dQw4w9WgXcQ');
  assert.equal(SendTo.youtubeId('https://rutube.ru/video/x/'), null);
});
test('classify', () => {
  assert.equal(SendTo.classify('https://youtu.be/dQw4w9WgXcQ').kind, 'youtube');
  assert.equal(SendTo.classify('https://x.ru/a/film.MP4?sig=1').kind, 'media');
  assert.equal(SendTo.classify('http://x.ru/live/index.m3u8').kind, 'media');
  assert.equal(SendTo.classify('https://rutube.ru/video/abc/').kind, 'web');
  const noScheme = SendTo.classify('youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(noScheme.kind, 'youtube');
  assert.equal(noScheme.url, 'https://youtube.com/watch?v=dQw4w9WgXcQ');
  const t = SendTo.classify('привет, глянь вечером');
  assert.equal(t.kind, 'text');
  assert.equal(t.url, null);
  assert.ok(SendTo.classify('https://x.ru/' + 'a'.repeat(200)).label.length <= 80);
});
test('classify: numbers and file names are text, not links', () => {
  for (const s of ['3.14', 'v1.2', 'file.txt', 'a.b']) assert.equal(SendTo.classify(s).kind, 'text', s);
  assert.equal(SendTo.classify('ya.ru').kind, 'web');
  assert.equal(SendTo.classify('ru.wikipedia.org/wiki/X').kind, 'web');
});
test('parseNtfy keeps server order for same-second messages', () => {
  const body = '{"id":"1","time":10,"event":"message","message":"a"}\n{"id":"2","time":10,"event":"message","message":"b"}\n{"id":"3","time":10,"event":"message","message":"c"}\n';
  assert.deepEqual(SendTo.parseNtfy(body).map(m => m.id), ['1', '2', '3']);
});
test('parseNtfy skips empty publishes ("triggered")', () => {
  const body = '{"id":"1","time":10,"event":"message","message":"triggered"}\n{"id":"2","time":11,"event":"message","message":"https://ya.ru"}\n';
  assert.deepEqual(SendTo.parseNtfy(body).map(m => m.id), ['2']);
});
test('parseNtfy', () => {
  const body = '{"id":"b","time":20,"event":"message","message":"2"}\n{"id":"k","time":5,"event":"keepalive"}\n{"id":"a","time":10,"event":"message","message":"1"}\n';
  assert.deepEqual(SendTo.parseNtfy(body).map(m => m.id), ['b', 'a']); // порядок сервера, без пересортировки
  assert.deepEqual(SendTo.parseNtfy('garbage\n'), []);
});
test('newerThan', () => {
  const m = [{ id: 'a', time: 100, message: '' }, { id: 'b', time: 900, message: '' }, { id: 'c', time: 950, message: '' }];
  assert.deepEqual(SendTo.newerThan(m, 'b', 1000, 600).map(x => x.id), ['c']);
  assert.deepEqual(SendTo.newerThan(m, null, 1000, 600).map(x => x.id), ['b', 'c']);
  // lastId есть, но в ответе его нет: сервер уже отдал только то, что после него (since=<id>) —
  // возраст не проверяем, иначе при сбитых часах ТВ сообщения терялись бы навсегда.
  assert.deepEqual(SendTo.newerThan(m, 'zz', 1000, 600).map(x => x.id), ['a', 'b', 'c']);
});
test('inbox: B arriving while A is opening is not shown until A finishes', () => {
  const box = new SendTo.Inbox();
  box.push({ label: 'A' }); box.push({ label: 'B' });
  assert.equal(box.next().label, 'A');
  assert.equal(box.view().kind, 'item');
  assert.equal(box.take().label, 'A');          // OK на A → открываем (асинхронно)
  assert.equal(box.next(), null);               // B не показываем, пока A открывается
  assert.equal(box.view(), null);
  box.done('нет сети');                         // открытие A упало
  assert.deepEqual(box.view(), { kind: 'error', text: 'нет сети' });
  assert.equal(box.next(), null);               // пока висит ошибка — B ждёт
  box.clearError();
  assert.equal(box.next().label, 'B');          // B показан, а не «призрак»
  assert.equal(box.view().kind, 'item');
});
test('inbox: cancel and text items', () => {
  const box = new SendTo.Inbox();
  box.push({ label: 'A' });
  box.next();
  assert.equal(box.cancel().label, 'A');
  assert.equal(box.view(), null);
  assert.equal(box.next(), null);
});
test('inbox: playing keeps busy so banners do not cover the video', () => {
  const box = new SendTo.Inbox();
  box.push({ label: 'video' }); box.next(); box.take();
  box.push({ label: 'B' });
  assert.equal(box.next(), null);
  box.done(null);
  assert.equal(box.next().label, 'B');
});
test('newerThan clock skew', () => {
  // часы ТВ отстают на час: сообщение «из будущего» и «старое» по часам ТВ — но после lastId
  const m = [{ id: 'x', time: 5000, message: '' }];
  assert.deepEqual(SendTo.newerThan(m, 'prev', 1000, 600).map(x => x.id), ['x']);
  assert.deepEqual(SendTo.newerThan([{ id: 'y', time: 100, message: '' }], 'prev', 9000, 600).map(x => x.id), ['y']);
});
