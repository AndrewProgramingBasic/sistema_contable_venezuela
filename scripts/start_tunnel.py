"""
Resilient Auto-Healing SSH DB Tunnel Supervisor
Keeps 127.0.0.1:5432 forwarded to remote 172.25.0.2:5432 via root@193.203.174.159.
Handles connection resets, VPN rekeying, and network drops by immediately reconnecting.
"""
import subprocess
import time
import socket

SSH_CMD = [
    "ssh",
    "-N",
    "-L", "127.0.0.1:5432:172.25.0.2:5432",
    "-o", "ServerAliveInterval=10",
    "-o", "ServerAliveCountMax=3",
    "-o", "ExitOnForwardFailure=yes",
    "-o", "TCPKeepAlive=yes",
    "-o", "StrictHostKeyChecking=no",
    "-o", "ConnectTimeout=10",
    "root@193.203.174.159"
]

def is_port_listening(host="127.0.0.1", port=5432):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(1)
    try:
        s.connect((host, port))
        s.close()
        return True
    except Exception:
        return False

def main():
    print("[SUPERVISOR] Starting persistent SSH DB tunnel supervisor...", flush=True)
    while True:
        try:
            print("[SUPERVISOR] Launching SSH tunnel...", flush=True)
            proc = subprocess.Popen(SSH_CMD, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
            # Give it 2 seconds to establish the forward
            time.sleep(2)
            if is_port_listening():
                print("[SUPERVISOR] Tunnel established! 127.0.0.1:5432 is accepting connections.", flush=True)
            
            # Stream any logs (e.g. disconnect messages)
            for line in proc.stdout:
                line_str = line.strip()
                if line_str:
                    print(f"[SSH] {line_str}", flush=True)
            
            proc.wait()
            ret = proc.returncode
            print(f"[SUPERVISOR] SSH process exited with code {ret}. Auto-reconnecting in 2 seconds...", flush=True)
        except Exception as e:
            print(f"[SUPERVISOR] Supervisor error: {e}. Retrying in 2 seconds...", flush=True)
        time.sleep(2)

if __name__ == "__main__":
    main()

