#!/usr/bin/env bash
# Start/stop the LifeSmart home agent on a Mac or a home server. Everything lives in ~/.smart-home-agent (settings, pid, log, library clone).
#   lifesmart-agent.sh setup    one time: clone the protocol library (pinned), ask for hub IP and server URL
#   lifesmart-agent.sh start    asks the two secrets (hidden) unless LS_LOCAL_PASSWORD / LS_AGENT_TOKEN are set; keeps the Mac awake
#   lifesmart-agent.sh stop | status | logs
# Secrets are never written to disk by this script.
set -euo pipefail
DIR="$HOME/.smart-home-agent"; ENVF="$DIR/env"; PID="$DIR/agent.pid"; LOG="$DIR/agent.log"
LIB_REPO="https://github.com/MapleEve/lifesmart-for-homeassistant.git"; LIB_COMMIT="4e650ac586fafa95bc937368c292c7e169707e40"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; AGENT="$HERE/lifesmart-agent.py"
PY="${PYTHON:-python3}"
alive() { [[ -f "$PID" ]] && kill -0 "$(cat "$PID")" 2>/dev/null; }

case "${1:-}" in
  setup)
    mkdir -p "$DIR"; chmod 700 "$DIR"
    [[ -d "$DIR/lib/.git" ]] || git clone -q "$LIB_REPO" "$DIR/lib"
    git -C "$DIR/lib" checkout -q "$LIB_COMMIT"
    read -r -p "Hub IP (e.g. 192.168.1.107): " host
    read -r -p "Smart Home server URL (https://...): " url
    printf 'LS_HUB=%q\nSH_SERVER=%q\nLS_LIB=%q\n' "$host" "$url" "$DIR/lib/custom_components/lifesmart" > "$ENVF"; chmod 600 "$ENVF"
    echo "Setup done. Next: $0 start";;
  start)
    [[ -f "$ENVF" ]] || { echo "Run '$0 setup' first."; exit 1; }
    alive && { echo "Already running (pid $(cat "$PID"))."; exit 0; }
    . "$ENVF"
    [[ -n "${LS_LOCAL_PASSWORD:-}" ]] || { read -r -s -p "Local hub password (hidden): " LS_LOCAL_PASSWORD; echo; export LS_LOCAL_PASSWORD; }
    [[ -n "${LS_AGENT_TOKEN:-}" ]] || { read -r -s -p "Agent token (hidden): " LS_AGENT_TOKEN; echo; export LS_AGENT_TOKEN; }
    [[ -f "$LOG" && $(wc -c < "$LOG") -gt 1000000 ]] && mv "$LOG" "$LOG.old"
    nohup "$PY" "$AGENT" --hub "$LS_HUB" --server "$SH_SERVER" --lib "$LS_LIB" >> "$LOG" 2>&1 &
    echo $! > "$PID"; unset LS_LOCAL_PASSWORD LS_AGENT_TOKEN
    command -v caffeinate >/dev/null && { caffeinate -i -w "$(cat "$PID")" & } # no sleep while the agent runs; ends with it
    sleep 3
    if alive; then echo "Started (pid $(cat "$PID")). Log: $LOG"; else echo "Stopped right away. Last log lines:"; tail -5 "$LOG"; rm -f "$PID"; exit 1; fi;;
  stop)
    if alive; then kill "$(cat "$PID")"; rm -f "$PID"; echo "Stopped."; else rm -f "$PID"; echo "Not running."; fi;;
  status)
    if alive; then echo "Running (pid $(cat "$PID"))."; tail -3 "$LOG" 2>/dev/null || true; else echo "Not running."; fi;;
  logs) tail -n 40 -f "$LOG";;
  # Automatic start at login and restart after any exit (internet loss, sleep, crash), so nothing has to be typed by hand.
  # The two secrets live in the macOS Keychain, never in a file.
  service-install)
    [[ -f "$ENVF" ]] || { echo "Run '$0 setup' first."; exit 1; }
    read -r -s -p "Local hub password (hidden): " p1; echo; read -r -s -p "Agent token (hidden): " p2; echo
    security add-generic-password -U -a "$USER" -s smart-home-hub-password -w "$p1"; security add-generic-password -U -a "$USER" -s smart-home-agent-token -w "$p2"; unset p1 p2
    PL="$HOME/Library/LaunchAgents/app.smarthome.agent.plist"; mkdir -p "$(dirname "$PL")"
    cat > "$PL" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>app.smarthome.agent</string>
<key>ProgramArguments</key><array><string>/bin/bash</string><string>$HERE/lifesmart-agent.sh</string><string>service-run</string></array>
<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>20</integer>
<key>StandardOutPath</key><string>$LOG</string><key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
PLIST
    launchctl unload "$PL" 2>/dev/null || true; launchctl load "$PL"; echo "Installed: the agent now starts at login and restarts itself. Log: $LOG";;
  service-run)  # called by launchd only
    . "$ENVF"
    export LS_LOCAL_PASSWORD="$(security find-generic-password -a "$USER" -s smart-home-hub-password -w)" LS_AGENT_TOKEN="$(security find-generic-password -a "$USER" -s smart-home-agent-token -w)"
    exec caffeinate -i "$PY" "$AGENT" --hub "$LS_HUB" --server "$SH_SERVER" --lib "$LS_LIB";;
  service-uninstall)
    PL="$HOME/Library/LaunchAgents/app.smarthome.agent.plist"; launchctl unload "$PL" 2>/dev/null || true; rm -f "$PL"
    security delete-generic-password -a "$USER" -s smart-home-hub-password >/dev/null 2>&1 || true; security delete-generic-password -a "$USER" -s smart-home-agent-token >/dev/null 2>&1 || true; echo "Removed.";;
  *) echo "usage: $0 setup|start|stop|status|logs|service-install|service-uninstall"; exit 2;;
esac
