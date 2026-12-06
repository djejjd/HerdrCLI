import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';

test('归档使用指定提交并记录可验证的版本与摘要',()=>{
  const out=mkdtempSync(join(tmpdir(),'herdr-build-'));
  try {
    execFileSync('python3',['scripts/build-layout.py','HEAD',out]);
    const manifest=JSON.parse(readFileSync(join(out,'manifest.json')));
    assert.equal(manifest.commit,execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim());
    const archive=join(out,manifest.archive);
    assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'),manifest.sha256);
    const layout=execFileSync('tar',['-xOf',archive,'layouts/agents-order.json']);
    assert.deepEqual(layout,execFileSync('git',['show','HEAD:layouts/agents-order.json']));
  } finally {rmSync(out,{recursive:true,force:true});}
});
