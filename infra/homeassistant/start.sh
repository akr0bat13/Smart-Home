#!/bin/sh
mkdir -p /config/custom_components
# HA_CONFIG_PROFILE=default (default_config, the original setup) or minimal (gateway only, see configuration.minimal.yaml).
# The previous file is kept as configuration.yaml.prev, so going back is: set the variable to default and redeploy.
PROFILE="${HA_CONFIG_PROFILE:-default}"
[ -f "/defaults/configuration.${PROFILE}.yaml" ] || PROFILE=default
if ! cmp -s "/defaults/configuration.${PROFILE}.yaml" /config/configuration.yaml; then
  [ -f /config/configuration.yaml ] && cp /config/configuration.yaml /config/configuration.yaml.prev
  cp "/defaults/configuration.${PROFILE}.yaml" /config/configuration.yaml
fi
# The integration always matches the version pinned in the image.
rm -rf /config/custom_components/xiaomi_home
cp -r /defaults/custom_components/xiaomi_home /config/custom_components/
rm -rf /config/custom_components/tcl_home_unofficial
cp -r /defaults/custom_components/tcl_home_unofficial /config/custom_components/
exec /init
