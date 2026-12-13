import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {copyFileSync,mkdtempSync,mkdirSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';

test('Herdr 入口保留参数边界并消除重复的 Codex no-daemon',()=>{
  const root=mkdtempSync(join(tmpdir(),'herdr-entry-'));
  const templates=join(root,'herdr-core/templates');mkdirSync(templates,{recursive:true});
  writeFileSync(join(templates,'codex.md'),'---\nname: codex\ncommand: /bin/echo --no-daemon\n---\n');
  const command=join(root,'codex');symlinkSync(resolve('mods/native-status/harness-entry.py'),command);
  const result=spawnSync(command,['--no-daemon','resume','demo id'],{env:{...process.env,HC_TERMINAL_ID:'test',XDG_CONFIG_HOME:root},encoding:'utf8'});
  assert.equal(result.status,0);assert.match(result.stdout,/^--no-daemon -c mcp_servers\.herdr_agents\.command=/);
  assert.match(result.stdout,/server\.mjs/);
  assert.match(result.stdout,/ resume demo id\s*$/);
  assert.equal(result.stdout.match(/--no-daemon/g).length,1);
});

test('模板已有 MCP 时只保留一个正式入口，恢复会话禁用共享 daemon',()=>{
  const root=mkdtempSync(join(tmpdir(),'herdr-entry-'));
  const templates=join(root,'herdr-core/templates');mkdirSync(templates,{recursive:true});
  const command=join(root,'codex');symlinkSync(resolve('mods/native-status/harness-entry.py'),command);
  writeFileSync(join(templates,'codex.md'),`---\ncommand: /bin/echo -c 'mcp_servers.herdr_agents.command="node"' -c 'mcp_servers.herdr_agents.args=["obsolete/server.py"]' -c 'other=true'\n---\n`);
  const result=spawnSync(command,['resume','demo'],{env:{...process.env,HC_TERMINAL_ID:'t1',XDG_CONFIG_HOME:root},encoding:'utf8'});
  assert.equal(result.status,0);
  assert.doesNotMatch(result.stdout,/server.py/);
  assert.match(result.stdout,/other=true --no-daemon .*server.mjs.*HC_TERMINAL_ID.*resume demo/);
  assert.equal(result.stdout.match(/herdr_agents.command/g).length,1);
});

test('安装不完整时拒绝旧 Python 入口，不影响正常 Codex 使用',()=>{
  const root=mkdtempSync(join(tmpdir(),'herdr-partial-'));
  const templates=join(root,'herdr-core/templates');mkdirSync(templates,{recursive:true});
  const command=join(root,'codex');
  copyFileSync(resolve('mods/native-status/harness-entry.py'),command);
  writeFileSync(join(templates,'codex.md'),`---\ncommand: /bin/echo -c 'mcp_servers.herdr_agents.command="python"' -c 'mcp_servers.herdr_agents.args=["obsolete/server.py"]'\n---\n`);
  const result=spawnSync(command,['resume','demo'],{env:{...process.env,HC_TERMINAL_ID:'t1',XDG_CONFIG_HOME:root},encoding:'utf8'});
  assert.equal(result.status,0);
  assert.match(result.stderr,/停止派工/);
  assert.doesNotMatch(result.stdout,/server.py/);
  assert.match(result.stdout,/herdr_agents.command=.*false.*herdr_agents.enabled=false.*resume demo/);
});
