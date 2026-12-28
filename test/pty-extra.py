#!/usr/bin/env python3
"""Run ./bootstrap --extra github on a terminal and answer its questions in turn.

Usage: pty-extra.py <cwd> [answer...]
Prints what the terminal showed; exits with bootstrap's own status.
"""
import os
import pty
import signal
import sys
import time

cwd, *answers = sys.argv[1:]
pid, fd = pty.fork()
if pid == 0:
    os.chdir(cwd)
    os.execv("./bootstrap", ["./bootstrap", "--extra", "github"])
signal.alarm(60)  # Fail rather than hang on a question nobody answers.
shown = seen = b""
while True:
    try:
        chunk = os.read(fd, 65536)
    except OSError:
        break
    if not chunk:
        break
    shown += chunk
    seen += chunk
    # Anywhere in it, not at the end: a cursor code can arrive with the question.
    if answers and b": " in seen:
        time.sleep(0.2)  # A hidden question is on screen just before it is listened to.
        os.write(fd, answers.pop(0).encode() + b"\n")
        seen = b""
sys.stdout.write(shown.decode(errors="replace"))
sys.exit(os.waitstatus_to_exitcode(os.waitpid(pid, 0)[1]))
