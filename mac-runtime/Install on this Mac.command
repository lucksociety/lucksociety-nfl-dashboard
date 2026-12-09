#!/bin/zsh
set -e
cd '/Users/danielreiss/Documents/Codex/LuckSocietyRuntime/sources/lucksociety-nfl-dashboard/mac-runtime'
echo 'This stops the identified setup preview, validates the runtime, and installs automatic startup.'
'/Users/danielreiss/.volta/tools/image/node/22.22.1/bin/node' scripts/install-launchagent.mjs --stop-preview
echo 'Validating the Mac model runtime before installing startup.'
'/Users/danielreiss/.volta/tools/image/node/22.22.1/bin/node' scripts/validate-install.mjs
if '/Users/danielreiss/.volta/tools/image/node/22.22.1/bin/node' scripts/install-launchagent.mjs; then
  /usr/bin/open http://127.0.0.1:8788/ || true
  echo 'Startup service loaded. Open http://127.0.0.1:8788/ to enter credentials.'
else
  echo 'macOS did not load automatic startup. Run the foreground service in this Terminal:'
  echo '/Users/danielreiss/.volta/tools/image/node/22.22.1/bin/node /Users/danielreiss/Documents/Codex/LuckSocietyRuntime/sources/lucksociety-nfl-dashboard/mac-runtime/server.mjs'
  echo 'The current local setup may already be running; do not start a second copy.'
fi
echo 'Press Return to close.'
read
