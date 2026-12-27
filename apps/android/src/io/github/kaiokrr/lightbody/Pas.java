package io.github.kaiokrr.lightbody;

import android.Manifest;
import android.annotation.TargetApi;
import android.content.Context;
import android.content.pm.PackageManager;
import android.health.connect.AggregateRecordsGroupedByPeriodResponse;
import android.health.connect.AggregateRecordsRequest;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.LocalTimeRangeFilter;
import android.health.connect.datatypes.StepsRecord;
import android.os.Build;
import android.os.OutcomeReceiver;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.fitness.FitnessLocal;
import com.google.android.gms.fitness.LocalRecordingClient;
import com.google.android.gms.fitness.data.LocalBucket;
import com.google.android.gms.fitness.data.LocalDataPoint;
import com.google.android.gms.fitness.data.LocalDataSet;
import com.google.android.gms.fitness.data.LocalDataType;
import com.google.android.gms.fitness.data.LocalField;
import com.google.android.gms.fitness.request.LocalDataReadRequest;
import java.text.SimpleDateFormat;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.Period;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/** Pas des 8 derniers jours : compteur du téléphone (enregistré par Android même appli fermée) et, si tu l'autorises, Santé Connect (montre, autres applis). */
final class Pas {
  static final String LIRE_SANTE = "android.permission.health.READ_STEPS";
  private static final int JOURS = 8;
  private final Context c;

  Pas(Context c) { this.c = c.getApplicationContext(); }

  boolean telephone() { return GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(c, LocalRecordingClient.LOCAL_RECORDING_CLIENT_MIN_VERSION_CODE) == ConnectionResult.SUCCESS; }
  boolean telephoneOk() { return Build.VERSION.SDK_INT < 29 || c.checkSelfPermission(Manifest.permission.ACTIVITY_RECOGNITION) == PackageManager.PERMISSION_GRANTED; }
  boolean santePossible() { return Build.VERSION.SDK_INT >= 34 && c.getSystemService("healthconnect") != null; }
  boolean santeOk() { return santePossible() && c.checkSelfPermission(LIRE_SANTE) == PackageManager.PERMISSION_GRANTED; }

  String etat() {
    if ((telephone() && telephoneOk() && Rappels.prefs(c).getBoolean("pas", false)) || santeOk()) return "granted";
    if (!telephone() && !santePossible()) return "unavailable";
    return Rappels.prefs(c).getBoolean("pasDemande", false) ? "denied" : "default";
  }

  /** Demande à Android d'enregistrer les pas en continu (sans pile en plus : c'est la puce du téléphone qui compte). */
  void demarrer(Consumer<Boolean> suite) {
    if (!telephone() || !telephoneOk()) { suite.accept(false); return; }
    FitnessLocal.getLocalRecordingClient(c).subscribe(LocalDataType.TYPE_STEP_COUNT_DELTA)
      .addOnSuccessListener(x -> { Rappels.prefs(c).edit().putBoolean("pas", true).apply(); suite.accept(true); })
      .addOnFailureListener(e -> { android.util.Log.w("lightBODY", "pas", e); suite.accept(false); });
  }

  /** Renvoie {st, sante, days:{"2026-12-27": 5432}} : pour chaque jour, la source qui a vu le plus de pas. */
  void lire(Consumer<String> suite) {
    Map<String, Long> jours = new TreeMap<>();
    lireTelephone(jours, () -> {
      if (santeOk()) Sante.lire(c, jours, () -> rendre(jours, suite)); else rendre(jours, suite);
    });
  }

  private void rendre(Map<String, Long> jours, Consumer<String> suite) {
    try { suite.accept(new JSONObject().put("st", etat()).put("sante", santeOk() ? "oui" : santePossible() ? "possible" : "").put("days", new JSONObject(jours)).toString()); }
    catch (JSONException ignore) { }
  }

  static void garder(Map<String, Long> jours, String jour, long n) { Long v = jours.get(jour); if (v == null || n > v) jours.put(jour, n); }

  private void lireTelephone(Map<String, Long> jours, Runnable suite) {
    if (!Rappels.prefs(c).getBoolean("pas", false) || !telephoneOk() || !telephone()) { suite.run(); return; }
    Calendar d = Calendar.getInstance();
    d.set(Calendar.HOUR_OF_DAY, 0); d.set(Calendar.MINUTE, 0); d.set(Calendar.SECOND, 0); d.set(Calendar.MILLISECOND, 0);
    d.add(Calendar.DAY_OF_MONTH, 1 - JOURS);
    LocalDataReadRequest r = new LocalDataReadRequest.Builder().aggregate(LocalDataType.TYPE_STEP_COUNT_DELTA).bucketByTime(1, TimeUnit.HOURS)
      .setTimeRange(d.getTimeInMillis() / 1000, System.currentTimeMillis() / 1000, TimeUnit.SECONDS).build();
    SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd", Locale.US);
    FitnessLocal.getLocalRecordingClient(c).readData(r).addOnSuccessListener(x -> {
      Map<String, Long> t = new TreeMap<>();
      for (LocalBucket b : x.getBuckets()) for (LocalDataSet s : b.getDataSets()) for (LocalDataPoint p : s.getDataPoints()) {
        String j = f.format(new Date(b.getStartTime(TimeUnit.MILLISECONDS)));
        Long v = t.get(j);
        t.put(j, (v == null ? 0 : v) + p.getValue(LocalField.FIELD_STEPS).asInt());
      }
      for (Map.Entry<String, Long> e : t.entrySet()) garder(jours, e.getKey(), e.getValue());
      suite.run();
    }).addOnFailureListener(e -> { android.util.Log.w("lightBODY", "pas", e); suite.run(); });
  }

  /** À part : ces classes n'existent qu'à partir d'Android 14. */
  @TargetApi(34) private static final class Sante {
    static void lire(Context c, Map<String, Long> jours, Runnable suite) {
      LocalDate auj = LocalDate.now();
      AggregateRecordsRequest<Long> r = new AggregateRecordsRequest.Builder<Long>(new LocalTimeRangeFilter.Builder().setStartTime(auj.minusDays(JOURS - 1).atStartOfDay()).setEndTime(LocalDateTime.now()).build())
        .addAggregationType(StepsRecord.STEPS_COUNT_TOTAL).build();
      c.getSystemService(HealthConnectManager.class).aggregateGroupByPeriod(r, Period.ofDays(1), c.getMainExecutor(), new OutcomeReceiver<List<AggregateRecordsGroupedByPeriodResponse<Long>>, HealthConnectException>() {
        @Override public void onResult(List<AggregateRecordsGroupedByPeriodResponse<Long>> l) {
          for (AggregateRecordsGroupedByPeriodResponse<Long> x : l) { Long n = x.get(StepsRecord.STEPS_COUNT_TOTAL); if (n != null) garder(jours, x.getStartTime().toLocalDate().toString(), n); }
          suite.run();
        }
        @Override public void onError(HealthConnectException e) { android.util.Log.w("lightBODY", "santé", e); suite.run(); }
      });
    }
  }
}
