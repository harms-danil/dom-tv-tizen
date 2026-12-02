const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const NATV = path.join(__dirname, '..', 'tools', 'natv');

// Заглушка curl: пишет аргументы и stdin в файлы, сеть не трогает.
function sandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'natv-'));
  fs.mkdirSync(path.join(dir, 'bin'));
  fs.mkdirSync(path.join(dir, 'home', '.config', 'dom-tv'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'home', '.config', 'dom-tv', 'topic'), 'domtv-test\n');
  const stub = path.join(dir, 'bin', 'curl');
  fs.writeFileSync(stub, '#!/bin/bash\nprintf "%s\\n" "$@" > "$STUB_OUT.args"\ncat > "$STUB_OUT.stdin"\n');
  fs.chmodSync(stub, 0o755);
  fs.writeFileSync(path.join(dir, 'secret.txt'), 'TOP SECRET');
  return dir;
}

test('natv never sends a local file for @-messages', () => {
  const dir = sandbox();
  const out = path.join(dir, 'stub');
  execFileSync(NATV, ['@secret.txt'], {
    cwd: dir,
    env: { PATH: path.join(dir, 'bin') + ':/usr/bin:/bin', HOME: path.join(dir, 'home'), STUB_OUT: out },
  });
  const args = fs.readFileSync(out + '.args', 'utf8').split('\n');
  const stdin = fs.readFileSync(out + '.stdin', 'utf8');
  assert.ok(!args.includes('@secret.txt'), 'сообщение не должно попадать в аргументы curl как @файл');
  assert.equal(stdin, '@secret.txt');
  assert.ok(args.includes('https://ntfy.sh/domtv-test'));
});
