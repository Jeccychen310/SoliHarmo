"""Launch the local studio. Standard-library only; no install or cloud account."""
import os
import json
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

ROOT = Path(__file__).resolve().parent
if sys.version_info < (3, 9):
    raise SystemExit('需要 Python 3.9 或更新版本。')
port_file = ROOT / '.studio-port'
try:
    remembered = port_file.read_text().strip()
except OSError:
    remembered = '8000'
requested = int(os.environ.get('PORT', remembered))
for port in range(requested, requested + 20):
    with socket.socket() as probe:
        try:
            probe.bind(('127.0.0.1', port))
        except OSError:
            try:
                with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/status', timeout=1) as response:
                    if json.load(response).get('app') == 'duet-studio-pixel':
                        webbrowser.open(f'http://127.0.0.1:{port}/')
                        raise SystemExit(0)
            except (OSError, ValueError):
                pass
            continue
        break
else:
    raise SystemExit('暂时没有可用端口，请稍后再试。')
env = os.environ.copy()
env['PORT'] = str(port)
try:
    port_file.write_text(str(port))
except OSError:
    pass
url = f'http://127.0.0.1:{port}/'
print('SoliHarmo：' + url, flush=True)
print('关闭此窗口可结束录音室。', flush=True)
child = subprocess.Popen([sys.executable, str(ROOT / 'server.py')], cwd=ROOT, env=env)

def open_ready():
    for _ in range(60):
        if child.poll() is not None:
            return
        try:
            with urllib.request.urlopen(url + 'api/status', timeout=1) as response:
                if response.status == 200:
                    webbrowser.open(url)
                    return
        except OSError:
            time.sleep(.2)

threading.Thread(target=open_ready, daemon=True).start()
try:
    raise SystemExit(child.wait())
except KeyboardInterrupt:
    child.terminate()
    child.wait()
