#!/usr/bin/env bash
# Construit l'APK non signée avec les seuls outils du SDK Android (pas de Gradle). usage : build.sh <sortie.apk> [--debug-mode]
set -euo pipefail
cd "$(dirname "$0")"
SDK=${ANDROID_HOME:?ANDROID_HOME manquant}; OUT=$(realpath -m "$1"); shift || true
BT=$(ls -d "$SDK"/build-tools/3* | sort -V | tail -1); JAR=$(ls -d "$SDK"/platforms/android-3[4-6]/android.jar | sort -V | tail -1)
T=$(mktemp -d); mkdir -p "$T/gen" "$T/cls"
"$BT/aapt2" compile --dir res -o "$T/res.zip"
"$BT/aapt2" link -I "$JAR" --manifest AndroidManifest.xml --min-sdk-version 24 --target-sdk-version 34 --version-code 1 --version-name 1.0 --java "$T/gen" "$@" -o "$T/base.apk" "$T/res.zip"
javac -nowarn -source 11 -target 11 -classpath "$JAR" -d "$T/cls" $(find src "$T/gen" -name '*.java')
"$BT/d8" --release --lib "$JAR" --min-api 24 --output "$T" $(find "$T/cls" -name '*.class')
(cd "$T" && zip -q base.apk classes.dex)
"$BT/zipalign" -f -p 4 "$T/base.apk" "$OUT"
rm -rf "$T"; ls -l "$OUT"
