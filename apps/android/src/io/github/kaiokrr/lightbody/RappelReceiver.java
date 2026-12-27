package io.github.kaiokrr.lightbody;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** L'heure d'un rappel est arrivée, un bouton de rappel a été touché, ou le téléphone vient de redémarrer. */
public class RappelReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) {
    String a = String.valueOf(i.getAction());
    switch (a) {
      case Rappels.SONNER: Rappels.sonner(c); break;
      case Rappels.PLUS_TARD: Rappels.plusTard(c, i.getStringExtra("x"), i.getIntExtra("min", 30)); break;
      case Rappels.ARRETER: Rappels.arreter(c); break;
      default: Rappels.armer(c);
    }
  }
}
