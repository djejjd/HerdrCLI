import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('Herdr 入口保留参数边界并消除重复的 Codex no-daemon',()=>{
  const root=mkdtempSync(join(tmpdir(),'herdr-entry-'));
  const templates=join(root,'herdr-core/templates');mkdirSync(templates,{recursive:true});
  writeFileSync(join(templates,'codex.md'),'---\nname: codex\ncommand: /bin/echo --no-daemon\n---\n');
  const command=join(root,'codex');symlinkSync(resolve('mods/native-status/harness-entry.py'),command);
  const result=spawnSync(command,['--no-daemon','resume','demo id'],{env:{...process.env,HC_TERMINAL_ID:'test',XDG_CONFIG_HOME:root},encoding:'utf8'});
  assert.equal(result.status,0);assert.equal(result.stdout.trim(),'--no-daemon resume demo id');
});
