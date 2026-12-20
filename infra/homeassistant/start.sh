#!/bin/sh
mkdir -p /config
[ -f /config/configuration.yaml ] || cp /defaults/configuration.yaml /config/configuration.yaml
exec /init
