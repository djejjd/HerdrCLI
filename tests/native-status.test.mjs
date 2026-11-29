import test from 'node:test';
import assert from 'node:assert/strict';
import {line} from '../mods/native-status/line.mjs';
test('同底色单行、目录紧接上下文，保留真实零值',()=>assert.equal(line({model:'Astra',mode:'low',cwd:'/tmp/demo',percent:0},['$0.00','余 $8']),'Astra · low · /tmp/demo · 上下文已用 0% · $0.00 · 余 $8'));
