// Claude 自定义状态行从标准输入读取当前会话快照。
import {line} from './line.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
let input='';
for await(const chunk of process.stdin) input+=chunk;
const state=JSON.parse(input);
const reader=fileURLToPath(new URL('../pane-grid/read.mjs',import.meta.url));
let rows=[];
try {const {stdout}=await promisify(execFile)(process.execPath,[reader,state.session_id,'claude','native'],{timeout:11000}); rows=JSON.parse(stdout)?.billing??[];} catch {}
console.log(line({model:state.model?.display_name,mode:[state.permission_mode,state.effort?.level].filter(Boolean).join(' '),cwd:state.cwd??state.workspace?.current_dir,percent:state.context_window?.used_percentage},rows));
