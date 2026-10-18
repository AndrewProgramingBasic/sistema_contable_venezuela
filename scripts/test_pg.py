import socket

s = socket.socket()
s.settimeout(3.0)
try:
    s.connect(("172.25.48.1", 5433))
    print("SOCKET_CONNECT_OK: Connected to 172.25.48.1:5433 successfully!")
    s.close()
except Exception as e:
    print("SOCKET_CONNECT_FAIL:", e)

