#!/usr/bin/env bash
# Essai de l'APK dans un émulateur : installation, écran, rappels, hors ligne. Captures dans sortie/
set -u
P=io.github.kaiokrr.lightbody; S=sortie; mkdir -p $S
cap() { sleep "${2:-1}"; adb exec-out screencap -p > "$S/android-$1.png"; }
js() { adb shell "am start -n $P/.MainActivity --es js \"eval(decodeURIComponent(escape(atob('$(printf %s "$1" | base64 -w0)'))))\"" > /dev/null; }
adb logcat -c; adb install -r $S/essai.apk
adb shell am start -W -n $P/.MainActivity; cap 1-premier-lancement 14
adb shell pm grant $P android.permission.POST_NOTIFICATIONS; adb shell pm grant $P android.permission.CAMERA
js "$(cat apps/tests/donnees.js)"; cap 2-jour 12
js "JSON.stringify({v:LBAndroid.info(),sw:!!navigator.serviceWorker.controller,schema:matchMedia('(prefers-color-scheme: dark)').matches,ua:navigator.userAgent})"; sleep 2
js "document.querySelector('nav.tabs [data-group=agenda]').click(),'agenda'"; sleep 1; js "document.querySelector('#subnav [data-view=routine]').click(),'journee'"; cap 3-ma-journee 2
js "document.querySelector('[data-act=notif]').click(),'rappels'"; cap 4-rappels 2
echo "== alarmes"; adb shell dumpsys alarm | grep -B2 -A8 "$P" | head -40 | tee $S/android-alarmes.txt
js "document.querySelector('[data-act=nttest]').click(),'test'"; sleep 1; adb shell input keyevent HOME; sleep 7; adb shell cmd statusbar expand-notifications; cap 5-notification 2; adb shell cmd statusbar collapse
adb shell am start -n $P/.MainActivity >/dev/null; sleep 2
js "setTimeout(()=>LBAndroid.post('plan',JSON.stringify([{id:'w',t:Date.now()+12000,title:'Debout !',text:'C’est le jour de ta mesure : passe sur la balance avant de manger.',act:'measure',ch:'wake',alarm:true},{id:'m',t:Date.now()+12000,title:'C’est l’heure de manger',text:'Vise ~710 kcal et 40 g de protéines. Idée : Poulet, riz et brocoli.',act:'add',ch:'meals'}])),2500),'plan'"; sleep 5; adb shell input keyevent HOME; sleep 13; adb shell dumpsys audio | grep -i -A3 "usage=USAGE_ALARM" | head -8 > $S/android-son.txt; adb shell cmd statusbar expand-notifications; cap 6-reveil 2
echo "== notifications actives"; adb shell dumpsys notification --noredact | grep -A3 "NotificationRecord.*$P" | cut -c1-220 | tee $S/android-notifs.txt; adb shell cmd statusbar collapse
adb shell am start -n $P/.MainActivity --es act measure >/dev/null; cap 7-ouvre-mesure 3
adb shell input keyevent BACK; sleep 1; js "document.querySelector('#sheet').classList.contains('open')?'feuille ouverte':'retour ferme la feuille'"; sleep 1
js "document.querySelector('[data-act=scan]').click(),'scan'"; cap 8-scanner 7; adb shell input keyevent BACK
adb shell svc wifi disable; adb shell svc data disable; sleep 3; adb shell am force-stop $P; adb shell am start -W -n $P/.MainActivity >/dev/null; cap 9-hors-ligne 7; adb shell svc wifi enable; adb shell svc data enable
adb logcat -d | grep -E "LBTEST|lightBODY|AndroidRuntime|FATAL|chromium.*(Uncaught|Error)" | tail -60 | tee $S/android-journal.txt
exit 0
