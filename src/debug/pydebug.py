"""Runs a Python file for Asciide's debugger: python pydebug.py file.py args...

Built on bdb from Python's own library, so there is nothing to install. It
waits on a port of this computer for Asciide, which has to know a secret word,
and talks in lines of JSON.
"""
import bdb
import json
import os
import queue
import sys
import threading
import types

MOST = 200  # entries of a list or dict to show


class Debugger(bdb.Bdb):
    def __init__(self, root, script):
        super().__init__()
        self.root = os.path.normcase(os.path.realpath(root)) + os.sep
        self.here = os.path.normcase(os.path.realpath(os.path.dirname(script))) + os.sep
        self.points = {}  # canonical file -> lines
        self.known = {}
        self.real = {}
        self.inbox = queue.Queue()
        self.conn = None
        self.started = False
        self.refs = []

    # ---------------------------------------------------------- where to stop

    def mine(self, file):
        """Is it the user's code, and not a library's?"""
        if file not in self.known:
            real = os.path.normcase(os.path.realpath(file))
            parts = real.split(os.sep)
            self.known[file] = (
                not file.startswith('<')
                and real.startswith((self.root, self.here))
                and not {'site-packages', 'dist-packages', '.venv', 'venv'} & set(parts)
                and not real.startswith(LIB)
            )
        return self.known[file] or self.canonic(file) in self.points

    def canonic(self, file):
        if file.startswith('<'):
            return file
        if file not in self.real:
            self.real[file] = os.path.normcase(os.path.realpath(file))
        return self.real[file]

    def set_points(self, files):
        now = {}
        for file, lines in files.items():
            code = code_lines(file)
            hit = {min([c for c in code if c >= n], default=0) for n in lines} if code else set(lines)
            hit.discard(0)
            if hit:
                now[self.canonic(file)] = hit
        self.points = now

    def break_here(self, frame):
        return frame.f_lineno in self.points.get(self.canonic(frame.f_code.co_filename), ())

    def break_anywhere(self, frame):
        return self.canonic(frame.f_code.co_filename) in self.points

    def dispatch_call(self, frame, arg):
        if self.botframe is not None and not self.mine(frame.f_code.co_filename):
            return None  # not line by line through libraries; what they call back is seen
        return super().dispatch_call(frame, arg)

    def set_continue(self):
        self._set_stopinfo(self.botframe, None, -1)  # bdb's own stops looking when it has no breakpoints

    def caller(self, frame):
        frame = frame.f_back
        while frame and frame is not self.botframe:
            if self.mine(frame.f_code.co_filename):
                return frame
            frame = frame.f_back
        return None

    def user_line(self, frame):
        if not self.started:
            self.started = True
            if not self.break_here(frame):
                return self.set_continue()
        if not self.mine(frame.f_code.co_filename):
            return None
        frames = []
        f = frame
        while f and f is not self.botframe:
            if self.mine(f.f_code.co_filename):
                frames.append((f, f.f_lineno))
            f = f.f_back
        how = self.pause(frames, 'line', '')
        if how == 'next':
            self.set_next(frame)
        elif how == 'into':
            self.set_step()
        elif how == 'out':
            up = self.caller(frame)
            if up:
                up.f_trace = self.trace_dispatch
                self._set_stopinfo(up, None)
            else:
                self.set_continue()
        else:
            self.set_continue()
        return None

    def user_return(self, frame, value):
        up = self.caller(frame)  # it may not have been looked at so far
        if up:
            up.f_trace = self.trace_dispatch

    # ---------------------------------------------------------------- talking

    def send(self, msg):
        try:
            self.conn.sendall((json.dumps(msg) + '\n').encode())
        except OSError:
            pass

    def listen(self, lines):
        try:
            for line in lines:
                m = json.loads(line)
                if m['cmd'] == 'breaks':
                    self.set_points(m['files'])
                else:
                    self.inbox.put(m)
        except (OSError, ValueError):
            pass
        self.points = {}
        self.inbox.put(None)

    def pause(self, frames, reason, text):
        """Tell Asciide, answer its questions, and return how to go on."""
        self.refs = []
        names = [{'name': f.f_code.co_name.replace('<module>', ''), 'file': os.path.abspath(f.f_code.co_filename), 'line': n} for f, n in frames[:50]]
        self.send({'event': 'paused', 'reason': reason, 'text': text, 'frames': names})
        while True:
            try:
                m = self.inbox.get(timeout=0.2)  # so that Ctrl+C gets through on Windows
            except queue.Empty:
                continue
            if m is None:
                return 'go'
            cmd = m['cmd']
            if cmd == 'quit':
                raise bdb.BdbQuit
            if cmd in ('go', 'next', 'into', 'out'):
                self.send({'event': 'resumed'})
                return cmd
            try:
                if cmd == 'vars':
                    out = self.variables(frames[m['frame']][0])
                elif cmd == 'more':
                    out = self.inside(self.refs[m['ref']])
                else:
                    f = frames[m['frame']][0]
                    out = [self.show('', eval(m['text'], f.f_globals, f.f_locals))]
                self.send({'id': m['id'], 'vars': out})
            except KeyboardInterrupt:
                raise
            except BaseException as e:
                self.send({'id': m['id'], 'error': '%s: %s' % (type(e).__name__, e)})

    def show(self, name, value):
        ref = None
        if value is not None and not isinstance(value, (str, bytes, int, float, complex, type, types.FunctionType, types.BuiltinFunctionType, types.ModuleType)):
            if isinstance(value, (dict, list, tuple, set, frozenset)):
                more = len(value) > 0
            else:
                more = bool(getattr(value, '__dict__', None)) or bool(getattr(type(value), '__slots__', None))
            if more:
                self.refs.append(value)
                ref = len(self.refs) - 1
        return {'name': name, 'value': short(value), 'ref': ref}

    def variables(self, frame):
        out = []
        top = frame.f_code.co_name == '<module>'
        for name, value in list(frame.f_locals.items()):
            if name.startswith(('__', '.')) or isinstance(value, types.ModuleType):
                continue
            if top and isinstance(value, (type, types.FunctionType, types.BuiltinFunctionType)):
                continue
            out.append(self.show(name, value))
        return out

    def inside(self, value):
        if isinstance(value, dict):
            pairs = [(short(k), v) for k, v in list(value.items())[:MOST]]
        elif isinstance(value, (list, tuple)):
            pairs = [('[%d]' % i, v) for i, v in enumerate(value[:MOST])]
        elif isinstance(value, (set, frozenset)):
            pairs = [('-', v) for v in list(value)[:MOST]]
        else:
            pairs = list(getattr(value, '__dict__', {}).items())
            for name in getattr(type(value), '__slots__', None) or ():
                if hasattr(value, name):
                    pairs.append((name, getattr(value, name)))
        return [self.show(str(k), v) for k, v in pairs]


def short(value):
    try:
        import reprlib

        r = reprlib.Repr()
        r.maxlist = r.maxtuple = r.maxset = r.maxfrozenset = r.maxdict = 20
        r.maxstring = r.maxother = r.maxlong = 300
        return r.repr(value).replace('\n', ' ')
    except Exception as e:
        return '<%s: %s>' % (type(value).__name__, e)


def code_lines(file):
    """The lines of a file that something can stop at."""
    try:
        with open(file, 'rb') as f:
            todo = [compile(f.read(), file, 'exec', dont_inherit=True)]
    except (OSError, SyntaxError, ValueError):
        return set()
    import dis

    out = set()
    while todo:
        code = todo.pop()
        out.update(n for _, n in dis.findlinestarts(code) if n)
        todo.extend(c for c in code.co_consts if isinstance(c, types.CodeType))
    return out


LIB = os.path.normcase(os.path.realpath(os.path.dirname(os.__file__))) + os.sep


def connect(folder):
    import hmac
    import secrets
    import socket

    word = secrets.token_hex(16)
    server = socket.socket()
    server.bind(('127.0.0.1', 0))
    server.listen(1)
    path = os.path.join(folder, '%d.py' % os.getpid())
    with open(path + '.new', 'w') as f:
        f.write('%d %s' % (server.getsockname()[1], word))
    os.replace(path + '.new', path)
    server.settimeout(20)
    while True:
        conn, _ = server.accept()
        conn.settimeout(5)
        lines = conn.makefile('r', encoding='utf-8')
        try:
            if hmac.compare_digest(lines.readline().strip().encode(), word.encode()):
                conn.settimeout(None)
                server.close()
                return conn, lines
        except (OSError, ValueError):
            pass
        conn.close()


def main():
    folder = os.environ.pop('ASCIIDE_DEBUG', '')
    root = os.environ.pop('ASCIIDE_DEBUG_ROOT', '') or os.getcwd()
    script = sys.argv[1]
    sys.argv = sys.argv[1:]
    sys.path[0] = os.path.dirname(os.path.abspath(script))
    dbg = Debugger(root, script)
    try:
        dbg.conn, lines = connect(folder)
        first = json.loads(lines.readline())
        dbg.set_points(first['files'])
        threading.Thread(target=dbg.listen, args=(lines,), daemon=True).start()
    except (OSError, ValueError) as e:
        print('Asciide did not answer, running without breakpoints: %s' % e, file=sys.stderr)
        dbg = None

    import traceback

    try:
        with open(script, 'rb') as f:
            code = compile(f.read(), script, 'exec', dont_inherit=True)
    except (OSError, SyntaxError, ValueError) as e:
        traceback.print_exception(type(e), e, None)
        sys.exit(1)
    space = sys.modules['__main__'].__dict__
    builtins = space.get('__builtins__')
    space.clear()
    space.update({'__name__': '__main__', '__file__': script, '__builtins__': builtins, '__doc__': None, '__package__': None, '__spec__': None, '__loader__': None})
    try:
        if dbg:
            dbg.run(code, space)
        else:
            exec(code, space)
    except SystemExit:
        raise
    except bdb.BdbQuit:
        sys.exit(1)
    except BaseException as e:
        tb = e.__traceback__
        while tb and tb.tb_frame.f_code is not code:
            tb = tb.tb_next
        frames = []
        at = tb
        while at:
            if dbg and dbg.mine(at.tb_frame.f_code.co_filename):
                frames.insert(0, (at.tb_frame, at.tb_lineno))
            at = at.tb_next
        if frames and not isinstance(e, KeyboardInterrupt):
            try:
                dbg.pause(frames, 'exception', '%s: %s' % (type(e).__name__, e))
            except (bdb.BdbQuit, KeyboardInterrupt):
                pass
        traceback.print_exception(type(e), e, tb)
        sys.exit(130 if isinstance(e, KeyboardInterrupt) else 1)


if __name__ == '__main__':
    # The program gets the name __main__ for itself; this goes on as a module.
    me = types.ModuleType('_asciide_debug')
    me.__file__ = __file__
    sys.modules[me.__name__] = me
    with open(__file__, encoding='utf-8') as source:
        exec(compile(source.read(), __file__, 'exec'), me.__dict__)
    me.main()
