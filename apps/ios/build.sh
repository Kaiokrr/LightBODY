#!/usr/bin/env bash
# Construit l'appli iPhone sans projet Xcode. usage : build.sh iphoneos <sortie.ipa> | build.sh iphonesimulator <dossier>
set -euo pipefail
cd "$(dirname "$0")"
SDK=$1; OUT=$2; T=$(mktemp -d); APP="$T/Payload/lightBODY.app"; mkdir -p "$APP"
if [ "$SDK" = iphoneos ]; then CIBLE=arm64-apple-ios16.0; PLUS=(-O); else CIBLE=$(uname -m)-apple-ios16.0-simulator; PLUS=(-O -D ESSAI); fi
xcrun -sdk "$SDK" swiftc -parse-as-library -swift-version 5 -module-name lightBODY -target "$CIBLE" "${PLUS[@]}" App.swift Rappels.swift Pas.swift -o "$APP/lightBODY"
xcrun actool Images.xcassets --compile "$APP" --platform "$SDK" --minimum-deployment-target 16.0 --app-icon AppIcon --target-device iphone --output-partial-info-plist "$T/icone.plist" > "$T/actool.txt" || { cat "$T/actool.txt"; exit 1; }
cp Info.plist "$APP/Info.plist"; cp reveil.wav "$APP/"
/usr/libexec/PlistBuddy -c "Merge $T/icone.plist" "$APP/Info.plist"
/usr/libexec/PlistBuddy -c "Add :DTPlatformName string $SDK" -c "Add :CFBundleSupportedPlatforms array" -c "Add :CFBundleSupportedPlatforms:0 string $([ "$SDK" = iphoneos ] && echo iPhoneOS || echo iPhoneSimulator)" "$APP/Info.plist"
plutil -convert binary1 "$APP/Info.plist"; printf 'APPL????' > "$APP/PkgInfo"
if [ "$SDK" = iphoneos ]; then rm -f "$OUT"; (cd "$T" && zip -qry "$OLDPWD/ipa.zip" Payload); mv ipa.zip "$OUT"; ls -l "$OUT"; else codesign -s - --force "$APP"; mkdir -p "$OUT"; rm -rf "$OUT/lightBODY.app"; cp -R "$APP" "$OUT/"; fi
rm -rf "$T"
