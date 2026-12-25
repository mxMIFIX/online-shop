from pathlib import Path
import os
import re
import signal
import sys

app = sys.argv[1]
if not re.fullmatch(r"app-[0-9-]+", app):
    raise SystemExit("Invalid Spark application ID")
matches = []
for process in Path("/proc").glob("[0-9]*/cmdline"):
    try:
        args = process.read_bytes().decode(errors="replace").split("\0")
    except (FileNotFoundError, PermissionError, ProcessLookupError):
        continue
    if ("org.apache.spark.executor.CoarseGrainedExecutorBackend" in args and
            "--app-id" in args and args[args.index("--app-id") + 1] == app):
        matches.append(int(process.parent.name))
if len(matches) != 1:
    raise SystemExit("Expected one active executor for " + app)
os.kill(matches[0], signal.SIGKILL)
print("Stopped executor", matches[0], "for", app)
