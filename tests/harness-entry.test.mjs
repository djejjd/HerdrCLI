import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync,copyFileSync,mkdtempSync,mkdirSync,symlinkSync,writeFileSync} from 'node:fs';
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

test('安装和重装保留模板，主管只预授权派工、对话、裁决，可关闭',()=>{
  const root=mkdtempSync(join(tmpdir(),'herdr install-'));
  const home=join(root,'config'),templates=join(home,'herdr-core/templates');
  mkdirSync(templates,{recursive:true});
  const template=join(templates,'codex.md');
  writeFileSync(template,`---\ncommand: /bin/echo -c 'other=true'\n---\n保留\n`);
  const env={...process.env,HOME:root,XDG_CONFIG_HOME:home,HC_TERMINAL_ID:'t1'};
  const entry=join(home,'herdr-app/mods/native-status/bin/codex');
  for(const mode of [true,true,false]){
    const install=spawnSync('python3',['scripts/dev/install-herdr-agents.py',...(mode?['--supervisor-first']:[])],{env,encoding:'utf8'});
    assert.equal(install.status,0,install.stderr);
    const result=spawnSync(entry,['resume','demo'],{env,encoding:'utf8'});
    assert.equal(result.status,0);
    assert.equal(result.stdout.includes('--supervisor-first'),mode);
    assert.equal(result.stdout.match(/herdr_agents.command=/g)?.length,1);
    assert.match(result.stdout,/other=true.*server.mjs.*resume demo/);
    assert.deepEqual(Array.from(result.stdout.matchAll(/tools\.(\w+)\.approval_mode="approve"/g),m=>m[1]),mode?['dispatch','message','decide']:[]);
    assert.equal(readFileSync(template,'utf8').endsWith('保留\n'),true);
  }
});

test('子方经过 Shell 包装器不继承模板主管权限，保留独立任务库',()=>{
  const root=mkdtempSync(join(tmpdir(),'herdr-child-'));
  const templates=join(root,'herdr-core/templates');mkdirSync(templates,{recursive:true});
  const command=join(root,'codex');symlinkSync(resolve('mods/native-status/harness-entry.py'),command);
  writeFileSync(join(templates,'codex.md'),`---\ncommand: /bin/echo -c 'mcp_servers.herdr_agents.tools.dispatch.approval_mode="approve"' -c 'mcp_servers.herdr_agents.tools.decide.approval_mode="approve"'\n---\n`);
  const result=spawnSync(command,['--no-daemon','-c','mcp_servers.herdr_agents.args=["server.mjs","--store","test"]','-c','mcp_servers.herdr_agents.tools.report.approval_mode="approve"'],{env:{...process.env,HC_TERMINAL_ID:'t2',XDG_CONFIG_HOME:root},encoding:'utf8'});
  assert.equal(result.status,0);
  assert.doesNotMatch(result.stdout,/tools\.(dispatch|decide)/);
  assert.match(result.stdout,/--store.*tools.report/);
  assert.equal(result.stdout.match(/herdr_agents.args=/g).length,1);
});
