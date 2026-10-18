"""
TCP Proxy running on Windows host that forwards connections from Docker/WSL to the local SSH tunnel on 127.0.0.1:5432.
"""
import socket
import threading
import sys

LISTEN_HOST = "0.0.0.0"
LISTEN_PORT = 5433
TARGET_HOST = "127.0.0.1"
TARGET_PORT = 5432

def forward(src, dst):
    try:
        while True:
            data = src.recv(4096)
            if not data:
                break
            dst.sendall(data)
    except Exception:
        pass
    finally:
        try: src.close()
        except Exception: pass
        try: dst.close()
        except Exception: pass

def handle_client(client_socket):
    try:
        target_socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        target_socket.connect((TARGET_HOST, TARGET_PORT))
        t1 = threading.Thread(target=forward, args=(client_socket, target_socket), daemon=True)
        t2 = threading.Thread(target=forward, args=(target_socket, client_socket), daemon=True)
        t1.start()
        t2.start()
    except Exception as e:
        client_socket.close()

def main():
    server = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    server.bind((LISTEN_HOST, LISTEN_PORT))
    server.listen(50)
    print(f"Proxy listening on {LISTEN_HOST}:{LISTEN_PORT} -> forwarding to {TARGET_HOST}:{TARGET_PORT}", flush=True)
    while True:
        client, addr = server.accept()
        handle_client(client)

if __name__ == "__main__":
    main()

