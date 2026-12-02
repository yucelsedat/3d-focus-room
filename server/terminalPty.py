import errno
import fcntl
import os
import pty
import select
import signal
import struct
import sys
import termios


master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
child_pid = os.fork()

if child_pid == 0:
    try:
        os.close(master)
        os.setsid()
        fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
        os.dup2(slave, 0)
        os.dup2(slave, 1)
        os.dup2(slave, 2)
        if slave > 2:
            os.close(slave)
        os.execvpe('/bin/bash', ['bash', '--noprofile', '--norc', '-i'], os.environ)
    except BaseException as error:
        os.write(2, f'terminal shell could not start: {error}\r\n'.encode())
        os._exit(127)

os.close(slave)


def terminate(_signum, _frame):
    try:
        os.killpg(child_pid, signal.SIGTERM)
    except ProcessLookupError:
        pass


signal.signal(signal.SIGTERM, terminate)
stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()

while True:
    try:
        readable, _, _ = select.select([master, stdin_fd], [], [])
    except InterruptedError:
        continue

    if stdin_fd in readable:
        try:
            incoming = os.read(stdin_fd, 65536)
        except OSError as error:
            if error.errno == errno.EINTR:
                continue
            break
        if not incoming:
            terminate(signal.SIGTERM, None)
            break
        try:
            os.write(master, incoming)
        except OSError:
            break

    if master in readable:
        try:
            outgoing = os.read(master, 65536)
        except OSError as error:
            if error.errno == errno.EIO:
                break
            if error.errno == errno.EINTR:
                continue
            raise
        if not outgoing:
            break
        view = memoryview(outgoing)
        while view:
            written = os.write(stdout_fd, view)
            view = view[written:]

try:
    _, status = os.waitpid(child_pid, 0)
    if os.WIFEXITED(status):
        sys.exit(os.WEXITSTATUS(status))
    if os.WIFSIGNALED(status):
        sys.exit(128 + os.WTERMSIG(status))
except ChildProcessError:
    pass
