import errno
import fcntl
import json
import os
import pty
import select
import signal
import socket
import struct
import sys
import termios


socket_path = sys.argv[1]
try:
    os.unlink(socket_path)
except FileNotFoundError:
    pass

listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
listener.bind(socket_path)
os.chmod(socket_path, 0o600)
listener.listen(1)
listener.setblocking(False)

master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 40, 120, 0, 0))
child_pid = os.fork()

if child_pid == 0:
    try:
        listener.close()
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
client = None
client_buffer = bytearray()
output_buffer = bytearray()
max_output = 250_000
running = True
exit_code = None
shutdown = False


def request_shutdown(_signum=None, _frame=None):
    global shutdown
    shutdown = True


signal.signal(signal.SIGTERM, request_shutdown)
signal.signal(signal.SIGINT, request_shutdown)


def close_client():
    global client, client_buffer
    if client is not None:
        try:
            client.close()
        except OSError:
            pass
    client = None
    client_buffer = bytearray()


def send_frame(frame):
    if client is None:
        return
    try:
        client.sendall((json.dumps(frame, ensure_ascii=False) + '\n').encode('utf-8'))
    except (BrokenPipeError, ConnectionResetError, OSError, socket.timeout):
        close_client()


def stop_shell():
    try:
        os.killpg(child_pid, signal.SIGTERM)
    except ProcessLookupError:
        pass


try:
    while not shutdown:
        readers = [listener]
        if master >= 0:
            readers.append(master)
        if client is not None:
            readers.append(client)
        try:
            readable, _, _ = select.select(readers, [], [], 0.5)
        except InterruptedError:
            readable = []

        for current in readable:
            if current is listener:
                try:
                    next_client, _ = listener.accept()
                    next_client.settimeout(0.5)
                    close_client()
                    client = next_client
                    send_frame({
                        'type': 'state',
                        'running': running,
                        'exitCode': exit_code,
                        'output': output_buffer.decode('utf-8', errors='replace'),
                    })
                except OSError:
                    pass
            elif current == master:
                try:
                    chunk = os.read(master, 65_536)
                except OSError as error:
                    if error.errno == errno.EIO:
                        chunk = b''
                    elif error.errno == errno.EINTR:
                        continue
                    else:
                        raise
                if not chunk:
                    master = -1
                else:
                    output_buffer.extend(chunk)
                    if len(output_buffer) > max_output:
                        del output_buffer[:-max_output]
                    send_frame({'type': 'output', 'text': chunk.decode('utf-8', errors='replace')})
            elif current is client:
                try:
                    chunk = client.recv(65_536)
                except socket.timeout:
                    continue
                except OSError:
                    close_client()
                    continue
                if not chunk:
                    close_client()
                    continue
                client_buffer.extend(chunk)
                while b'\n' in client_buffer:
                    line, _, remaining = client_buffer.partition(b'\n')
                    client_buffer = bytearray(remaining)
                    try:
                        frame = json.loads(line.decode('utf-8'))
                    except (UnicodeDecodeError, json.JSONDecodeError):
                        continue
                    if frame.get('type') == 'input' and running and master >= 0:
                        value = frame.get('input')
                        if isinstance(value, str):
                            os.write(master, value.encode('utf-8'))
                    elif frame.get('type') == 'close':
                        shutdown = True
                        break

        if running:
            try:
                waited, status = os.waitpid(child_pid, os.WNOHANG)
            except ChildProcessError:
                waited, status = child_pid, 0
            if waited == child_pid:
                running = False
                if os.WIFEXITED(status):
                    exit_code = os.WEXITSTATUS(status)
                elif os.WIFSIGNALED(status):
                    exit_code = 128 + os.WTERMSIG(status)
                send_frame({'type': 'exit', 'code': exit_code})
finally:
    if running:
        stop_shell()
        try:
            os.waitpid(child_pid, 0)
        except (ChildProcessError, InterruptedError):
            pass
    close_client()
    listener.close()
    if master >= 0:
        os.close(master)
    try:
        os.unlink(socket_path)
    except FileNotFoundError:
        pass
