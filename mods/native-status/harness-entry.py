#!/usr/bin/env python3
"""Herdr 本机 shell 与工作台恢复共用入口，复用本机模板的 command。"""
import json
import os
from pathlib import Path
import shlex
import shutil
import sys


def configure_agents(command, search, args):
    """解析本机正式入口，避免旧模板重复注入。"""
    server = Path(__file__).resolve().parents[1] / 'herdr-agents' / 'server.mjs'
    node = shutil.which('node', path=search)
    key = 'mcp_servers.herdr_agents.'
    flags = []
    for arg in command:
        if not arg.startswith(key + 'args='):
            continue
        try:
            argv = json.loads(arg.split('=', 1)[1])
        except ValueError:
            continue
        if not isinstance(argv, list) or not argv or not isinstance(argv[0], str):
            continue
        candidate = Path(argv[0])
        if candidate.is_absolute() and candidate.name == 'server.mjs' and candidate.is_file():
            server = candidate
            if '--supervisor-first' in argv:
                flags = ['--supervisor-first']
    # 子终端自带独立任务库及角色配置，不得叠加主管预授权。
    child = any(arg.startswith(key + 'args=') and '"--store"' in arg for arg in args)
    supervisor = {key + 'tools.' + tool + '.approval_mode="approve"'
                  for tool in ('dispatch', 'decide', 'message')}

    prefixes = tuple(key + field + '=' for field in ('command', 'args', 'env_vars'))
    merged = []
    index = 0
    while index < len(command):
        if (command[index] in ('-c', '--config') and index + 1 < len(command)
                and (command[index + 1].startswith(prefixes) or (child and command[index + 1] in supervisor))):
            index += 2
            continue
        merged.append(command[index])
        index += 1
    if child:
        return merged
    if node and server.is_file():
        command = merged + ['-c', key + 'command=' + json.dumps(node),
                            '-c', key + 'args=' + json.dumps([str(server), '--root', os.getcwd(), *flags]),
                            '-c', key + 'env_vars=["HC_TERMINAL_ID"]']
    else:
        command = merged + ['-c', key + 'command="/usr/bin/false"', '-c', key + 'enabled=false']
        print('Herdr 正式 MCP 入口不可用，停止派工，禁止用实验版替代。', file=sys.stderr)
    return command


def main():
    name = Path(sys.argv[0]).name
    args = sys.argv[1:]
    bin_dir = Path(sys.argv[0]).absolute().parent
    search = os.pathsep.join(part for part in os.get_exec_path() if Path(part).resolve() != bin_dir.resolve())
    os.environ['PATH'] = search
    config = Path(os.getenv('XDG_CONFIG_HOME') or Path.home() / '.config')
    template = config / 'herdr-core' / 'templates' / (name + '.md')
    command = []
    if os.getenv('HC_TERMINAL_ID') and template.is_file():
        lines = template.read_text().splitlines()
        if lines and lines[0] == '---' and '---' in lines[1:]:
            for line in lines[1:lines.index('---', 1)]:
                if line.startswith('command:'):
                    command = shlex.split(line.partition(':')[2].strip())
                    break
    if not command:
        executable = shutil.which(name, path=search)
        if not executable:
            sys.exit(f'Herdr 找不到 {name} 的本机命令')
        command = [executable]
    if name == 'codex' and os.getenv('HC_TERMINAL_ID'):
        if '--no-daemon' not in command:
            command.append('--no-daemon')
        if args[:1] == ['--no-daemon']:
            args = args[1:]
        command = configure_agents(command, search, args)
    os.execvp(command[0], command + args)


if __name__ == '__main__':
    main()
