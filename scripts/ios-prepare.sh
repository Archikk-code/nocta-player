#!/bin/bash
# Проект iOS не хранится в репозитории: Capacitor создаёт его из своего шаблона (mobile/ios),
# а этот скрипт дописывает то, что нужно Nocta. Запускается только на macOS (GitHub Actions, .github/workflows/ios.yml).
set -euo pipefail

cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
APP=mobile/ios/App/App
PLIST="$APP/Info.plist"

rm -rf mobile/ios
npx cap add ios

cp mobile/ios-app/AppDelegate.swift "$APP/AppDelegate.swift"

plist() { /usr/libexec/PlistBuddy -c "$1" "$PLIST"; }

plist "Set :CFBundleDisplayName Nocta"
# Музыка в фоне: вместе с категорией звука в AppDelegate.
plist "Add :UIBackgroundModes array"
plist "Add :UIBackgroundModes:0 string audio"
# Звук и обложки отдаёт Node.js внутри приложения по http://127.0.0.1, всё внешнее идёт по https.
plist "Add :NSAppTransportSecurity dict"
plist "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true"
# Ссылка на профиль nocta://u/…
plist "Add :CFBundleURLTypes array"
plist "Add :CFBundleURLTypes:0 dict"
plist "Add :CFBundleURLTypes:0:CFBundleURLName string com.nocta.player"
plist "Add :CFBundleURLTypes:0:CFBundleURLSchemes array"
plist "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string nocta"

# Значок: iOS не принимает прозрачность, поэтому логотип проходит через JPEG, где её нет.
ICON="$APP/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png"
sips -s format jpeg -s formatOptions 100 nocta-logo.png --out /tmp/nocta-icon.jpg > /dev/null
sips -s format png /tmp/nocta-icon.jpg --out "$ICON" > /dev/null

# Версия и идентификатор в проекте Xcode.
PBX=mobile/ios/App/App.xcodeproj/project.pbxproj
BUILD=$(node -p "const [a,b,c]=require('./package.json').version.split('.').map(Number); a*10000+b*100+c")
sed -i '' \
  -e "s/MARKETING_VERSION = [^;]*;/MARKETING_VERSION = $VERSION;/g" \
  -e "s/CURRENT_PROJECT_VERSION = [^;]*;/CURRENT_PROJECT_VERSION = $BUILD;/g" \
  "$PBX"

npx cap sync ios
echo "Проект iOS готов: Nocta $VERSION ($BUILD)"
