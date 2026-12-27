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
# mise à jour depuis l'appli : télécharge l'APK du site et ouvre l'installateur
adb shell appops set $P REQUEST_INSTALL_PACKAGES allow; sleep 3; js "LBAndroid.post('update',JSON.stringify({url:'https://kaiokrr.github.io/LightBODY/installer/lightBODY.apk'})),'maj'"; cap 10-mise-a-jour 12
adb shell input keyevent HOME
# le vrai lien partagé : téléchargement, signature, installation, démarrage
curl -sL -D - -o $S/lien.apk https://kaiokrr.github.io/LightBODY/installer/lightBODY.apk | grep -i -E "^HTTP|content-type|content-length" | tee $S/android-lien.txt
$(ls -d $ANDROID_HOME/build-tools/3* | sort -V | tail -1)/apksigner verify --print-certs $S/lien.apk | head -3 | tee -a $S/android-lien.txt
adb uninstall $P; adb install $S/lien.apk | tee -a $S/android-lien.txt; adb shell am start -W -n $P/.MainActivity >> $S/android-lien.txt; cap 11-lien 14; adb shell input keyevent HOME; sleep 1; adb shell input swipe 500 1800 500 400; cap 12-icone 2; rm -f $S/lien.apk
# pas : refus puis Santé Connect avec de faux pas
adb uninstall $P > /dev/null; adb install -r $S/essai.apk > /dev/null; adb shell pm grant $P android.permission.POST_NOTIFICATIONS; adb shell am start -W -n $P/.MainActivity > /dev/null; sleep 10
js "$(cat apps/tests/donnees.js)"; sleep 9; js "'services Google : '+LBAndroid.info()"; sleep 1
js "document.querySelector('.g-act').click();setTimeout(()=>document.querySelector('[data-act=stepson]')?.click(),700),'demande des pas'"; cap 13-demande-pas 5
adb shell pm grant $P android.permission.ACTIVITY_RECOGNITION; adb shell pm grant $P android.permission.health.READ_STEPS; adb shell pm grant $P android.permission.health.WRITE_STEPS; adb shell input keyevent BACK; sleep 1
adb shell am start -n $P/.MainActivity --ei pas 6321 > /dev/null; sleep 4; js "LBAndroid.post('stepsask','null'),'pas'"; sleep 6
js "[LBAndroid.info(),JSON.stringify(JSON.parse(localStorage['lightbody.v1']).activity)].join(' ')"; sleep 1; js "document.querySelector('#sheet').classList.contains('open')||document.querySelector('.g-act').click(),1"; cap 14-pas 3
adb logcat -d | grep -E "LBTEST|lightBODY|AndroidRuntime|FATAL|chromium.*(Uncaught|Error)" | tail -60 | tee $S/android-journal.txt
exit 0
