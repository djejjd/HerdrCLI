#!/usr/bin/env python3
"""把交互式 Herdr MCP 安装到版本目录，最后切换 Codex 模板。"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import tempfile

MODS = Path(__file__).resolve().parents[2] / 'mods'
KEY = 'mcp_servers.herdr_agents.'
TOOLS = ('dispatch', 'message', 'decide')
CONFIG = Path(os.getenv('XDG_CONFIG_HOME') or Path.home() / '.config')


def arguments(old, server, node, enabled):
    """仅替换受管参数，保留其他工具和用户明确设置的审批限制。"""
    args = shlex.split(old)
    if not args or not Path(args[0]).is_absolute():
        raise ValueError('模板需使用 Codex 可执行文件的绝对路径')
    new = []
    managed = tuple(KEY + field + '=' for field in ('command', 'args', 'env_vars'))
    approvals = [KEY + f'tools.{tool}.approval_mode="approve"' for tool in TOOLS]
    index = 0
    while index < len(args):
        if args[index] in ('-c', '--config') and index + 1 < len(args):
            option = args[index + 1]
            if option.startswith(managed) or option in approvals:
                index += 2
                continue
            if option.startswith(KEY) and 'approval_mode' in option and enabled:
                raise ValueError('模板含单独审批策略，未覆盖')
        new.append(args[index])
        index += 1
    if '--no-daemon' not in new:
        new.append('--no-daemon')
    flags = ['--supervisor-first'] if enabled else []
    new.extend(['-c', KEY + 'command=' + json.dumps(str(node)),
                '-c', KEY + 'args=' + json.dumps([str(server), *flags]),
                '-c', KEY + 'env_vars=["HC_TERMINAL_ID"]'])
    if enabled:
        for option in approvals:
            new.extend(['-c', option])
    return new


def replace(path, content, mode):
    """同目录写完再替换，避免留下半份模板。"""
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        tmp.write(content)
    os.chmod(tmp.name, mode)
    os.replace(tmp.name, path)


def install(enabled):
    """检查模板、依赖、旧入口，按内容摘要安装并保留回退材料。"""
    template = CONFIG / 'herdr-core/templates/codex.md'
    entry = CONFIG / 'herdr-app/mods/native-status/harness-entry.py'
    link = entry.parent / 'bin/codex'
    if template.is_symlink() or entry.is_symlink() or (os.path.lexists(link) and link.resolve() != entry.resolve()):
        raise ValueError('入口与已有配置冲突')
    original = template.read_text()
    lines = original.splitlines(keepends=True)
    if lines[0].strip() != '---':
        raise ValueError('缺少模板头')
    end = next(i for i, line in enumerate(lines[1:], 1) if line.strip() == '---')
    index, = [i for i, line in enumerate(lines[:end]) if line.startswith('command:')]
    node = Path(shutil.which('node') or 'node').resolve(strict=True)
    subprocess.run([node, '-e', 'require("node:sqlite")'], check=True)
    sources = [MODS / 'herdr-agents' / name for name in ('server.mjs', 'core.mjs', 'tasks.mjs')]
    wrapper = (MODS / 'native-status/harness-entry.py').read_bytes()
    version = hashlib.sha256(wrapper + b''.join(src.read_bytes() for src in sources)).hexdigest()[:16]
    target = Path.home() / '.local/share/herdr-app/herdr-agents' / version
    cmd = arguments(lines[index][8:], target / 'server.mjs', node, enabled)
    lines[index] = 'command: ' + shlex.join(cmd) + '\n'
    target.mkdir(parents=True, exist_ok=True)
    for src in sources:
        replace(target / src.name, src.read_bytes(), 0o600)
    link.parent.mkdir(parents=True, exist_ok=True)
    backup = Path(tempfile.mkdtemp(prefix='before-', dir=target))
    shutil.copy2(template, backup / 'codex.md')
    if entry.exists():
        shutil.copy2(entry, backup / entry.name)
    replace(entry, wrapper, 0o755)
    if not link.is_symlink():
        link.symlink_to('../harness-entry.py')
    replace(template, ''.join(lines).encode(), template.stat().st_mode)
    print('安装目录', target, '备份', backup)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--supervisor-first', action='store_true', help='仅预授权 Herdr 角色所需协作接口')
    install(parser.parse_args().supervisor_first)
