#!/usr/bin/env bash
# Essai de l'appli dans le simulateur iPhone. Captures dans sortie/
set -u
P=io.github.kaiokrr.lightbody; S=sortie; mkdir -p $S
ID=$(xcrun simctl list devices available -j | python3 -c "
import json,sys
d=json.load(sys.stdin)['devices']; l=[(tuple(int(n) for n in k.split('iOS-')[1].split('-')),x['name'],x['udid']) for k,v in d.items() if 'iOS-' in k for x in v if x['name'].startswith('iPhone')]
l.sort(); print(l[-1][2]); print(l[-1],file=sys.stderr)")
xcrun simctl boot "$ID"; xcrun simctl bootstatus "$ID" -b > /dev/null; xcrun simctl status_bar "$ID" override --time 12:41 --batteryLevel 100 --batteryState charged --cellularBars 4 || true
xcrun simctl install "$ID" $S/sim/lightBODY.app
cap() { sleep "${2:-1}"; xcrun simctl io "$ID" screenshot "$S/ios-$1.png" > /dev/null 2>&1; }
lancer() { xcrun simctl terminate "$ID" $P 2>/dev/null; SIMCTL_CHILD_LBJS="$1" xcrun simctl launch "$ID" $P; }
res() { cat "$(xcrun simctl get_app_container "$ID" $P data)/Documents/essai.txt" 2>/dev/null; echo; }
lancer "return 1"; cap 1-premier-lancement 14
sed -i '' 's/wake: true/wake: false/' apps/tests/donnees.js # la fenêtre d'autorisation du réveil cacherait l'écran
lancer "$(sed 's/^(() => {/return (() => {/' apps/tests/donnees.js)"; cap 2-jour 16
lancer "return JSON.stringify({lb:window.__LB,sw:!!navigator.serviceWorker?.controller,cam:!!navigator.mediaDevices?.getUserMedia,partage:!!navigator.share,haut:getComputedStyle(document.body,'::before').height,ua:navigator.userAgent})"; sleep 14; res | tee $S/ios-etat.txt
lancer "window.webkit.messageHandlers.lb.postMessage({c:'test',d:JSON.stringify({title:'C’est l’heure de manger',text:'Vise ~710 kcal et 40 g de protéines. Idée : Poulet, riz et brocoli.',act:'add',ch:'meals'})}); return 'ok'"; sleep 7; xcrun simctl launch "$ID" com.apple.Preferences >/dev/null; cap 5-notification 4; res >> $S/ios-etat.txt
lancer "document.querySelector('nav.tabs [data-group=agenda]').click(); await new Promise(r=>setTimeout(r,600)); document.querySelector('#subnav [data-view=routine]').click(); await new Promise(r=>setTimeout(r,600)); document.querySelector('[data-act=notif]').click(); return 'ok'"; cap 3-rappels 14
lancer "document.querySelector('[data-act=scan]').click(); return 'ok'"; cap 4-scanner 14
lancer "window.webkit.messageHandlers.lb.postMessage({c:'plan',d:JSON.stringify([{id:'w',t:Date.now()+36e5,title:'Debout !',text:'x',ch:'wake',alarm:true}])}); return 'ok'"; cap 6-reveil 12; res >> $S/ios-etat.txt
# lien public : la source et l'IPA
curl -sL https://kaiokrr.github.io/LightBODY/installer/source.json | python3 -c "import json,sys; d=json.load(sys.stdin); print('source', d['apps'][0]['versions'][0]['version'], d['apps'][0]['versions'][0]['size'])" >> $S/ios-etat.txt
curl -sL -o /tmp/l.ipa -w 'ipa %{http_code} %{size_download} %{content_type}\n' https://kaiokrr.github.io/LightBODY/installer/lightBODY.ipa >> $S/ios-etat.txt
lancer "document.querySelector('.g-act').click(); return document.querySelector('.g-act').innerText"; cap 7-bouger 12; res | head -1 >> $S/ios-etat.txt
lancer "document.querySelector('nav.tabs [data-group=repas]').click(); return 'ok'"; cap 8-repas 11
xcrun simctl terminate "$ID" $P; xcrun simctl launch "$ID" $P > /dev/null; for i in 1 2 3 4 5 6; do xcrun simctl io "$ID" screenshot "$S/ios-9-ouverture$i.png" > /dev/null 2>&1; done
xcrun simctl spawn "$ID" log show --last 3m --predicate 'process == "lightBODY" AND messageType >= 16' --style compact 2>/dev/null | tail -30 | cut -c1-220 > $S/ios-journal.txt
exit 0
