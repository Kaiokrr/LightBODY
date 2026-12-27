package io.github.kaiokrr.lightbody;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.service.notification.StatusBarNotification;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Rappels programmés sur le téléphone. L'appli web envoie la liste des 7 prochains jours (heure, titre, texte) ; ici on règle seulement la prochaine alarme. */
final class Rappels {
  static final String SONNER = "io.github.kaiokrr.lightbody.SONNER", PLUS_TARD = "io.github.kaiokrr.lightbody.PLUS_TARD", ARRETER = "io.github.kaiokrr.lightbody.ARRETER";
  private static final String[][] CANAUX = { { "meals", "Repas" }, { "goal", "Bilan du soir" }, { "bed", "Coucher" }, { "measure", "Mesure de la semaine" }, { "train", "Séance" }, { "photo", "Photo du soir" }, { "recap", "Récap de la semaine" } };
  private static final int ID_REVEIL = 900;

  static SharedPreferences prefs(Context c) { return c.getSharedPreferences("lightbody", Context.MODE_PRIVATE); }
  private static JSONArray plan(Context c) { try { return new JSONArray(prefs(c).getString("plan", "[]")); } catch (JSONException e) { return new JSONArray(); } }

  static void enregistrer(Context c, String json) throws JSONException {
    new JSONArray(json); // illisible : on garde l'ancien plan
    prefs(c).edit().putString("plan", json).apply();
    armer(c);
  }

  /** Règle l'alarme du prochain rappel. Un réveil passe par setAlarmClock (icône réveil, jamais retardé). */
  static void armer(Context c) {
    AlarmManager am = c.getSystemService(AlarmManager.class);
    PendingIntent pi = PendingIntent.getBroadcast(c, 1, new Intent(c, RappelReceiver.class).setAction(SONNER), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    am.cancel(pi);
    long maintenant = System.currentTimeMillis(), t = Long.MAX_VALUE;
    boolean reveil = false;
    JSONArray l = plan(c);
    for (int i = 0; i < l.length(); i++) {
      JSONObject x = l.optJSONObject(i);
      long q = x == null ? 0 : x.optLong("t");
      if (q <= maintenant || q > t) continue;
      reveil = x.optBoolean("alarm") || (q == t && reveil);
      t = q;
    }
    if (t == Long.MAX_VALUE) return;
    try {
      if (reveil) am.setAlarmClock(new AlarmManager.AlarmClockInfo(t, ouvrir(c, "", 0)), pi);
      else if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi);
      else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi);
    } catch (SecurityException e) { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, t, pi); }
  }

  /** Affiche tout ce qui est dû (et pas plus vieux que 30 min, par exemple après un redémarrage), puis règle la suite. */
  static void sonner(Context c) {
    long maintenant = System.currentTimeMillis(), fait = prefs(c).getLong("fait", 0), max = fait;
    JSONArray l = plan(c);
    for (int i = 0; i < l.length(); i++) {
      JSONObject x = l.optJSONObject(i);
      long t = x == null ? 0 : x.optLong("t");
      if (t <= fait || t > maintenant + 1500 || t < maintenant - 30 * 60000L) continue;
      afficher(c, x);
      max = Math.max(max, t);
    }
    prefs(c).edit().putLong("fait", max).apply();
    armer(c);
  }

  static void plusTard(Context c, String json, int minutes) {
    try {
      JSONObject x = new JSONObject(json);
      NotificationManager nm = c.getSystemService(NotificationManager.class);
      nm.cancel(id(x));
      JSONArray l = plan(c);
      l.put(x.put("t", System.currentTimeMillis() + minutes * 60000L));
      prefs(c).edit().putString("plan", l.toString()).apply();
      armer(c);
    } catch (JSONException ignore) { }
  }

  static void arreter(Context c) { c.getSystemService(NotificationManager.class).cancel(ID_REVEIL); }
  static void essai(Context c, String json) { try { afficher(c, new JSONObject(json)); } catch (JSONException ignore) { } }

  /** L'appli vient de s'ouvrir : les rappels affichés n'ont plus d'intérêt (sauf un réveil en train de sonner). */
  static void nettoyer(Context c) {
    NotificationManager nm = c.getSystemService(NotificationManager.class);
    for (StatusBarNotification n : nm.getActiveNotifications()) if (n.getId() != ID_REVEIL) nm.cancel(n.getId());
  }

  private static int id(JSONObject x) { return x.optBoolean("alarm") ? ID_REVEIL : 100 + (x.optString("ch").hashCode() & 0x1ff); }

  private static PendingIntent ouvrir(Context c, String act, int code) {
    return PendingIntent.getActivity(c, 1000 + code, new Intent(c, MainActivity.class).setAction("ouvrir." + act).putExtra("act", act).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  private static Notification.Action bouton(Context c, String titre, String action, JSONObject x, int minutes) {
    Intent i = new Intent(c, RappelReceiver.class).setAction(action).putExtra("x", x.toString()).putExtra("min", minutes);
    return new Notification.Action.Builder(Icon.createWithResource(c, R.drawable.ic_notif), titre, PendingIntent.getBroadcast(c, id(x) + minutes, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE)).build();
  }

  private static void canaux(NotificationManager nm) {
    if (Build.VERSION.SDK_INT < 26) return;
    for (String[] x : CANAUX) nm.createNotificationChannel(new NotificationChannel(x[0], x[1], "photo".equals(x[0]) || "recap".equals(x[0]) ? NotificationManager.IMPORTANCE_DEFAULT : NotificationManager.IMPORTANCE_HIGH));
    NotificationChannel r = new NotificationChannel("wake", "Réveil", NotificationManager.IMPORTANCE_HIGH);
    r.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
    r.enableVibration(true);
    r.setVibrationPattern(new long[] { 0, 600, 500, 600, 900 });
    nm.createNotificationChannel(r);
  }

  private static void afficher(Context c, JSONObject x) {
    NotificationManager nm = c.getSystemService(NotificationManager.class);
    canaux(nm);
    boolean reveil = x.optBoolean("alarm");
    String ch = reveil ? "wake" : x.optString("ch", "meals"), titre = x.optString("title"), texte = x.optString("text"), act = x.optString("act");
    int id = id(x);
    Notification.Builder b = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, ch) : new Notification.Builder(c).setDefaults(Notification.DEFAULT_ALL).setPriority(Notification.PRIORITY_HIGH);
    b.setSmallIcon(R.drawable.ic_notif).setColor(0xFF8E5CFF).setContentTitle(titre).setContentText(texte).setStyle(new Notification.BigTextStyle().bigText(texte))
      .setContentIntent(ouvrir(c, act, id)).setAutoCancel(true).setShowWhen(true).setCategory(reveil ? Notification.CATEGORY_ALARM : Notification.CATEGORY_REMINDER);
    if (reveil) {
      if (Build.VERSION.SDK_INT < 26) b.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build());
      b.setOngoing(true).setVisibility(Notification.VISIBILITY_PUBLIC);
      if (Build.VERSION.SDK_INT >= 26) b.setTimeoutAfter(15 * 60000L); // s'arrête tout seul au bout d'un quart d'heure
      b.addAction(bouton(c, "Arrêter", ARRETER, x, 0)).addAction(bouton(c, "10 min de plus", PLUS_TARD, x, 10));
    } else if ("meals".equals(ch)) {
      b.addAction(new Notification.Action.Builder(Icon.createWithResource(c, R.drawable.ic_notif), "Scanner", ouvrir(c, "scan", 1)).build()).addAction(bouton(c, "Dans 30 min", PLUS_TARD, x, 30));
    }
    Notification n = b.build();
    if (reveil) n.flags |= Notification.FLAG_INSISTENT; // le son tourne en boucle jusqu'à « Arrêter »
    nm.notify(id, n);
  }
}
