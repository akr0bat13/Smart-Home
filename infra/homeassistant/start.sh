#!/bin/sh
mkdir -p /config/custom_components
[ -f /config/configuration.yaml ] || cp /defaults/configuration.yaml /config/configuration.yaml
# The integration always matches the version pinned in the image.
rm -rf /config/custom_components/xiaomi_home
cp -r /defaults/custom_components/xiaomi_home /config/custom_components/
exec /init
