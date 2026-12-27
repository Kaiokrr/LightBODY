package io.github.kaiokrr.lightbody;

import android.app.Activity;
import android.content.Intent;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.InsertRecordsResponse;
import android.health.connect.datatypes.Metadata;
import android.health.connect.datatypes.StepsRecord;
import android.os.Build;
import android.os.OutcomeReceiver;
import android.util.Log;
import android.webkit.WebView;
import java.time.Instant;
import java.util.Collections;

/** Version de test seulement : scripts envoyés par adb et faux pas dans Santé Connect. Absent de l'APK publiée. */
final class Essai {
  static void lancer(Activity a, WebView web, Intent i) {
    String code = i.getStringExtra("js");
    if (code != null) web.postDelayed(() -> web.evaluateJavascript(code, r -> Log.i("LBTEST", String.valueOf(r))), 300);
    int pas = i.getIntExtra("pas", 0);
    if (pas > 0 && Build.VERSION.SDK_INT >= 34) {
      Instant fin = Instant.now(), debut = fin.minusSeconds(600);
      a.getSystemService(HealthConnectManager.class).insertRecords(Collections.singletonList(new StepsRecord.Builder(new Metadata.Builder().build(), debut, fin, pas).build()), a.getMainExecutor(), new OutcomeReceiver<InsertRecordsResponse, HealthConnectException>() {
        @Override public void onResult(InsertRecordsResponse r) { Log.i("LBTEST", "pas ajoutés " + pas); }
        @Override public void onError(HealthConnectException e) { Log.i("LBTEST", "pas refusés " + e); }
      });
    }
  }
}
