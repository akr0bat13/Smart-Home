#!/usr/bin/env python3
"""Read-only camera check on the home LAN. Only the IPs you pass are touched: one TCP connect per common video port
(no scan of the network, no passwords, no login) and an unauthenticated RTSP OPTIONS where port 554/8554 is open.
Run:  python3 scripts/camera-probe.py 192.168.1.X 192.168.1.Y        (IPs from your router's client list, NOMI-IPC-...)
Prints open ports and the RTSP/ONVIF-relevant server line only. Nothing is written to disk or sent anywhere."""
import socket, sys
PORTS = {80: "http", 443: "https", 554: "rtsp", 8554: "rtsp-alt", 8000: "http-alt", 8080: "http-alt", 8899: "onvif-alt", 5000: "misc", 1935: "rtmp", 10554: "rtsp-alt"}

def tcp(ip, port):
    try:
        with socket.create_connection((ip, port), 2): return True
    except OSError: return False

def rtsp_options(ip, port):
    try:
        with socket.create_connection((ip, port), 3) as s:
            s.sendall(f"OPTIONS rtsp://{ip}:{port}/ RTSP/1.0\r\nCSeq: 1\r\n\r\n".encode()); s.settimeout(3)
            return s.recv(1024).decode(errors="replace").splitlines()[:6]
    except OSError as e: return [f"no answer ({type(e).__name__})"]

for ip in sys.argv[1:] or sys.exit(__doc__):
    open_ports = [p for p in PORTS if tcp(ip, p)]
    print(f"{ip}: open {[f'{p}/{PORTS[p]}' for p in open_ports] or 'none (offline or all closed)'}")
    for p in open_ports:
        if p in (554, 8554, 10554): print(f"  RTSP OPTIONS on {p}:", *rtsp_options(ip, p), sep="\n    ")
