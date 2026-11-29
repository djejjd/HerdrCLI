#!/usr/bin/env python3
"""在 Herdr 的交互终端中，仅移除 Claude 2.1.332 最底行的空闲导航帧。"""
import errno
import fcntl
import os
import pty
import re
import select
import signal
import struct
import sys
import termios
import tty


START = b'\x1b[?25l\x1b[H\r'
END = b'\x1b[?25h'
COLUMN = rb'\x1b\[\d{1,4}G'
GAP = rb'(?: +|' + COLUMN + rb')'
NAVIGATION = re.compile(
    rb'(?:\(shift\+tab' + GAP + b'to' + GAP + rb'cycle\)' + GAP + rb')?'
    + '·'.encode() + GAP + '←'.encode() + GAP + b'for' + GAP + b'agents'
    + rb'(?=(?:\x1b\[[0-9;]*[mK])*\x1b\[(\d{1,4});1H\x1b\[\d{1,4};\d{1,4}H'
    + re.escape(END) + rb'$)')
CSI = re.compile(rb'\x1b\[([0-9;]*)([A-Za-z])')


def bottom_row(prefix, rows):
    # Claude 每个差分帧从左上角开始定位。只接受可解释的行移动。
    row = 1
    for control in re.finditer(rb'\x1b\[[0-?]*[ -/]*[@-~]|[\x00-\x09\x0a-\x1c]', prefix):
        token = control.group()
        if token == b'\r': continue
        match = CSI.fullmatch(token)
        if not match: return False
        op = match[2]
        first = match[1].split(b';')[0]
        count = int(first or 1)
        if op in (b'H', b'f'): row = count
        elif op == b'B': row = min(rows, row + count)
        elif op == b'A': row = max(1, row - count)
        elif op not in (b'C', b'D', b'G', b'm', b'K'): return False
    return row == rows


def strip_hint(frame, rows):
    match = NAVIGATION.search(frame)
    if not match or int(match[1]) != rows or not bottom_row(frame[len(START):match.start()], rows):
        return frame
    # 以相同单元格数的空白擦除旧字形，保留客户端的颜色与光标状态。
    blank = re.sub(rb'[^\x1b]+|\x1b\[\d+G', lambda part: part[0] if part[0].startswith(b'\x1b')
                   else b' ' * len(part[0].decode('utf-8')), match[0])
    return frame[:match.start()] + blank + frame[match.end():]


class HintFilter:
    """只抑制已知的独立绘制帧；超过上限、超时或其它帧均原样传递。"""
    def __init__(self, rows):
        self.rows = rows
        self.pending = b''

    def flush(self):
        data, self.pending = self.pending, b''
        return data

    def feed(self, data):
        data = self.flush() + data
        output = bytearray()
        while data:
            start = data.find(START)
            if start < 0:
                length = min(len(data), len(START) - 1)
                while length and not START.startswith(data[-length:]):
                    length -= 1
                output.extend(data[:len(data)-length]); self.pending = data[len(data)-length:]
                break
            output.extend(data[:start]); data = data[start:]
            end = data.find(END, len(START))
            nested = data.find(START, len(START))
            if nested >= 0 and (end < 0 or nested < end):
                output.extend(data[:nested]); data = data[nested:]; continue
            if end < 0:
                if len(data) <= 8192:
                    self.pending = data
                else:
                    output.extend(data)
                break
            end += len(END)
            frame, data = data[:end], data[end:]
            output.extend(strip_hint(frame, self.rows))
        return bytes(output)


def write_all(fd, data):
    while data:
        count = os.write(fd, data)
        data = data[count:]


def forward(argv):
    # 原进程 exec Claude 并直接保有控制终端、键盘与信号，仅把输出接到从端。
    master, slave = pty.openpty()
    tty.setraw(slave)
    def copy_size():
        size = fcntl.ioctl(0, termios.TIOCGWINSZ, bytes(8))
        fcntl.ioctl(master, termios.TIOCSWINSZ, size)
        return struct.unpack('HHHH', size)[0]
    stream = HintFilter(copy_size())
    if os.fork() != 0:
        os.close(master)
        for fd in (1,2): os.dup2(slave, fd)
        os.close(slave)
        os.execvp(argv[0], argv)
    os.close(slave)
    for sig in (signal.SIGINT, signal.SIGQUIT, signal.SIGTERM):
        signal.signal(sig, signal.SIG_IGN)
    def resize(_signal, _frame):
        stream.rows = copy_size()
    signal.signal(signal.SIGWINCH, resize)
    try:
        while True:
            ready = select.select([master], [], [], 0.02 if stream.pending else None)[0]
            if not ready:
                write_all(1, stream.flush()); continue
            try:
                data = os.read(master, 65536)
            except OSError as error:
                if error.errno != errno.EIO: raise
                break
            if not data: break
            write_all(1, stream.feed(data))
        write_all(1, stream.flush())
    finally:
        os.close(master)
        os._exit(0)


if __name__ == '__main__':
    args = sys.argv[1:]
    if not args: sys.exit(2)
    if not all(os.isatty(fd) for fd in (0, 1, 2)) or len({os.ttyname(fd) for fd in (0, 1, 2)}) != 1:
        os.execvp(args[0], args)
    sys.exit(forward(args))
