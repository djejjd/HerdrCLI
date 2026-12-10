#!/usr/bin/env python3
"""Herdr 本机 shell 与工作台恢复共用入口，复用本机模板的 command。"""
import json
import os
from pathlib import Path
import shlex
import shutil
import sys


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
    if name == 'codex' and '--no-daemon' in command and args[:1] == ['--no-daemon']:
        args = args[1:]
    if name == 'codex' and os.getenv('HC_TERMINAL_ID'):
        server = Path(__file__).resolve().parents[1] / 'herdr-agents' / 'server.mjs'
        node = shutil.which('node', path=search)
        if node and server.is_file():
            config_key = 'mcp_servers.herdr_agents.'
            command += ['-c', config_key + 'command=' + json.dumps(node),
                        '-c', config_key + 'args=' + json.dumps([str(server), '--root', os.getcwd()]),
                        '-c', config_key + 'env_vars=["HC_TERMINAL_ID"]']
    os.execvp(command[0], command + args)


if __name__ == '__main__':
    main()
