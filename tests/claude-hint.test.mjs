// 用真实 2.1.332 帧验证分包、普通正文及非交互退出语义。
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const script=fileURLToPath(new URL('../mods/native-status/claude-hint.py',import.meta.url));
test('Claude 四种空闲模式的完整与逐字节帧，非底行与正文原样通过',()=>{
  const probe=`import runpy,sys
Filter=runpy.run_path(sys.argv[1])['HintFilter']
for offset,mid,dot in [(18,b'(shift+tab\\x1b[30Gto\\x1b[33Gcycle)\\x1b[40G',40),(17,b'(shift+tab\\x1b[29Gto\\x1b[32Gcycle)\\x1b[39G',39),(21,b'(shift+tab\\x1b[33Gto\\x1b[36Gcycle)\\x1b[43G',43),(19,b'',20)]:
 prefix=b'\\x1b[?25l\\x1b[H\\r\\x1b[%dC\\x1b[35B'%offset
 suffix='·'.encode()+b'\\x1b[%dG'%(dot+2)+'←'.encode()+b'\\x1b[%dGfor\\x1b[%dGagents'%(dot+4,dot+8)+b'\\x1b[36;1H\\x1b[33;3H\\x1b[?25h'
 frame=prefix+mid+suffix
 for size in (1,3,len(frame)):
  f=Filter(36); output=b''.join(f.feed(frame[i:i+size]) for i in range(0,len(frame),size))+f.flush(); assert b'agents' not in output
 for sample in (frame.replace(b'[35B',b'[34B'),b'Here is the text: '+suffix):
  f=Filter(36);assert f.feed(sample)+f.flush()==sample
`;
  const res=spawnSync('python3',['-c',probe,script],{encoding:'utf8'});
  assert.equal(res.status,0,res.stderr);
});
test('非 TTY 原样执行，透传退出码和标准输出',()=>{
 const res=spawnSync('python3',[script,'/bin/sh','-c','echo "for agents"; exit 7'],{encoding:'utf8'});
 assert.equal(res.status,7);assert.equal(res.stdout,'for agents\n');
});

test('交互 PID、键盘、窗口初始列数、信号和退出状态归原程序',()=>{
  const probe=`import fcntl,os,pty,select,signal,struct,sys,termios,time,tty
adapter=sys.argv[1]
for terminate in (False,True):
 master,slave=pty.openpty();fcntl.ioctl(slave,termios.TIOCSWINSZ,struct.pack('HHHH',36,160,0,0));pid=os.fork()
 if pid==0:
  os.setsid();fcntl.ioctl(slave,termios.TIOCSCTTY,0)
  for fd in range(3):os.dup2(slave,fd)
  os.close(master); os.close(slave)
  app="import os,tty;tty.setraw(0);print('READY',os.getpid(),os.get_terminal_size(1).columns,flush=True);print(os.read(0,1).decode(),flush=True);raise SystemExit(7)"
  os.execv(sys.executable,[sys.executable,adapter,sys.executable,'-c',app])
 os.close(slave);s=b'';target=f'READY {pid} 160'.encode();end=time.monotonic()+3
 while target not in s and time.monotonic()<end:
  if select.select([master],[],[],.1)[0]:s+=os.read(master,4096)
 assert target in s,s
 if terminate:os.kill(pid,signal.SIGTERM)
 else:os.write(master,b'x')
 _,status=os.waitpid(pid,0);assert os.waitstatus_to_exitcode(status)==(-signal.SIGTERM if terminate else 7);os.close(master)
`;
  const res=spawnSync('python3',['-c',probe,script],{encoding:'utf8',timeout:10000});
  assert.equal(res.status,0,res.stderr);
});
