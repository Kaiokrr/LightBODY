package io.github.kaiokrr.lightbody;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationManager;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/** Coquille Android de lightBODY : affiche l'appli web et lui ajoute rappels, appareil photo, partage et fichiers. */
public class MainActivity extends Activity {
  static final String SITE = "https://kaiokrr.github.io/LightBODY/", HOTE = "kaiokrr.github.io";
  static final int VERSION = 2;
  private static final int P_CAMERA_DIRECT = 1, P_CAMERA_PHOTO = 2, P_NOTIF = 3, P_PAS = 4, P_SANTE = 5, R_FICHIER = 10, R_PHOTO = 11, R_ENREGISTRER = 12, R_SOURCES = 13;

  private WebView web;
  private Pas pas;
  private boolean pret;
  private String aOuvrir, aEnregistrer;
  private ValueCallback<Uri[]> choix;
  private Uri photo;
  private File photoFichier;
  private PermissionRequest demandeCamera;

  @Override protected void onCreate(Bundle etat) {
    super.onCreate(etat);
    SharedPreferences p = Rappels.prefs(this);
    pas = new Pas(this);
    couleurs(p.getInt("bg", 0xFF0B0814), p.getInt("bar", 0xFF281E3C), p.getBoolean("day", false));
    FrameLayout racine = new FrameLayout(this);
    web = new WebView(this);
    web.setBackgroundColor(p.getInt("bg", 0xFF0B0814));
    racine.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
    setContentView(racine);

    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false); // aperçu de la caméra
    s.setAllowFileAccess(false);
    s.setTextZoom(Math.min(s.getTextZoom(), 115)); // respecte un texte un peu plus grand sans casser l'affichage
    s.setUserAgentString(s.getUserAgentString() + " lightBODY/" + VERSION);
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    web.addJavascriptInterface(new Pont(), "LBAndroid");
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Chrome());
    aOuvrir = getIntent().getStringExtra("act");
    web.loadUrl(SITE);
    Essai.lancer(this, web, getIntent());
  }

  @Override protected void onNewIntent(Intent i) {
    super.onNewIntent(i);
    setIntent(i);
    String act = i.getStringExtra("act");
    if (act != null) { if (pret) js("window.lbOpen && lbOpen(" + JSONObject.quote(act) + ")"); else aOuvrir = act; }
    Essai.lancer(this, web, i);
  }

  @Override protected void onResume() { super.onResume(); web.onResume(); Rappels.nettoyer(this); }
  @Override protected void onPause() { web.onPause(); super.onPause(); }
  @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }

  @Override public void onBackPressed() {
    if (!pret) { super.onBackPressed(); return; }
    web.evaluateJavascript("!!(window.lbBack && lbBack())", r -> { if (!"true".equals(r)) moveTaskToBack(true); });
  }

  private void js(String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }

  private void couleurs(int fond, int barre, boolean jour) {
    getWindow().setStatusBarColor(fond);
    int f = jour ? View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR : 0;
    if (Build.VERSION.SDK_INT >= 26) { getWindow().setNavigationBarColor(barre); if (jour) f |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR; }
    getWindow().getDecorView().setSystemUiVisibility(f);
    if (web != null) web.setBackgroundColor(fond);
  }

  private boolean a(String permission) { return checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED; }

  private String etatNotif() {
    if (Build.VERSION.SDK_INT >= 33 && !a(Manifest.permission.POST_NOTIFICATIONS)) return Rappels.prefs(this).getBoolean("demande", false) ? "denied" : "default";
    return getSystemService(NotificationManager.class).areNotificationsEnabled() ? "granted" : "denied";
  }

  /** Appelé par l'appli web : une commande et ses données en JSON. */
  private final class Pont {
    @JavascriptInterface public String info() { return "{\"os\":\"android\",\"v\":" + VERSION + ",\"notif\":\"" + etatNotif() + "\"}"; }

    @JavascriptInterface public void post(String c, String d) {
      runOnUiThread(() -> { try { commande(c, d); } catch (Exception e) { android.util.Log.w("lightBODY", c, e); } });
    }
  }

  private void commande(String c, String d) throws Exception {
    switch (c) {
      case "ready":
        pret = true;
        if (aOuvrir != null) { js("window.lbOpen && lbOpen(" + JSONObject.quote(aOuvrir) + ")"); aOuvrir = null; }
        break;
      case "colors": {
        JSONObject o = new JSONObject(d);
        int bg = Color.parseColor(o.getString("bg")), bar = Color.parseColor(o.getString("bar"));
        boolean jour = o.optBoolean("day");
        Rappels.prefs(this).edit().putInt("bg", bg).putInt("bar", bar).putBoolean("day", jour).apply();
        couleurs(bg, bar, jour);
        break;
      }
      case "plan": Rappels.enregistrer(this, d); break;
      case "test": { String x = d; web.postDelayed(() -> Rappels.essai(getApplicationContext(), x), 5000); break; }
      case "ask":
        if (Build.VERSION.SDK_INT >= 33 && !a(Manifest.permission.POST_NOTIFICATIONS)) {
          Rappels.prefs(this).edit().putBoolean("demande", true).apply();
          requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, P_NOTIF);
        } else if (!"granted".equals(etatNotif())) js("window.lbNotif && lbNotif('denied')");
        break;
      case "settings": startActivity(new Intent(Build.VERSION.SDK_INT >= 26 ? Settings.ACTION_APP_NOTIFICATION_SETTINGS : Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
          .putExtra("android.provider.extra.APP_PACKAGE", getPackageName()).setData(Build.VERSION.SDK_INT >= 26 ? null : Uri.parse("package:" + getPackageName()))); break;
      case "share": {
        JSONObject o = new JSONObject(d);
        startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, o.optString("title")).putExtra(Intent.EXTRA_TEXT, o.optString("text")), o.optString("title")));
        break;
      }
      case "save": {
        JSONObject o = new JSONObject(d);
        aEnregistrer = o.getString("text");
        startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, o.getString("name")), R_ENREGISTRER);
        break;
      }
      case "steps": envoyerPas(); break;
      case "stepsask": demanderPas(); break;
      case "stepsante": if (pas.santePossible()) requestPermissions(new String[] { Pas.LIRE_SANTE }, P_SANTE); break;
      case "haptic": vibrer(d.replace("\"", "")); break;
      case "open": startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(new JSONObject(d).getString("url")))); break;
      case "update": telecharger(new JSONObject(d).getString("url")); break;
      default: break;
    }
  }

  private void envoyerPas() { pas.lire(x -> js("window.lbSteps && lbSteps(" + x + ")")); }

  private void demanderPas() {
    SharedPreferences p = Rappels.prefs(this);
    if (!pas.telephone()) { if (pas.santePossible()) requestPermissions(new String[] { Pas.LIRE_SANTE }, P_SANTE); else envoyerPas(); return; }
    if (pas.telephoneOk()) { pas.demarrer(ok -> envoyerPas()); return; }
    // refusé deux fois : Android ne repose plus la question, il faut passer par les réglages
    if (p.getBoolean("pasDemande", false) && !shouldShowRequestPermissionRationale(Manifest.permission.ACTIVITY_RECOGNITION)) startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
    else requestPermissions(new String[] { Manifest.permission.ACTIVITY_RECOGNITION }, P_PAS);
    p.edit().putBoolean("pasDemande", true).apply();
  }

  private void vibrer(String quoi) {
    int k;
    switch (quoi) {
      case "tick": k = HapticFeedbackConstants.CLOCK_TICK; break;
      case "select": k = Build.VERSION.SDK_INT >= 27 ? HapticFeedbackConstants.TEXT_HANDLE_MOVE : HapticFeedbackConstants.CLOCK_TICK; break;
      case "success": k = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.LONG_PRESS; break;
      case "warn": k = Build.VERSION.SDK_INT >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS; break;
      case "heavy": k = HapticFeedbackConstants.LONG_PRESS; break;
      default: k = HapticFeedbackConstants.VIRTUAL_KEY;
    }
    web.performHapticFeedback(k);
  }

  /** Mise à jour de la coquille : télécharge l'APK du site puis ouvre l'installateur d'Android (qui vérifie que la signature est la même). */
  private void telecharger(String adresse) {
    if (!adresse.startsWith(SITE) || !adresse.endsWith(".apk")) return;
    dire("Téléchargement de la mise à jour…");
    new Thread(() -> {
      File f = FichierProvider.maj(this);
      try {
        HttpURLConnection h = (HttpURLConnection) new URL(adresse).openConnection();
        h.setConnectTimeout(15000);
        h.setReadTimeout(30000);
        h.setUseCaches(false);
        if (h.getResponseCode() != 200) throw new java.io.IOException("HTTP " + h.getResponseCode());
        f.getParentFile().mkdirs();
        try (InputStream i = h.getInputStream(); OutputStream o = new FileOutputStream(f)) { byte[] t = new byte[16384]; for (int n; (n = i.read(t)) > 0; ) o.write(t, 0, n); }
        runOnUiThread(this::installer);
      } catch (Exception e) { runOnUiThread(() -> dire("Téléchargement impossible, réessaie plus tard")); }
    }).start();
  }

  private void installer() {
    if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
      dire("Autorise lightBODY à installer sa mise à jour, puis reviens");
      startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())), R_SOURCES);
      return;
    }
    startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(FichierProvider.uri(FichierProvider.maj(this)), "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
  }

  private void dire(String t) { Toast.makeText(this, t, Toast.LENGTH_LONG).show(); }

  private final class Client extends WebViewClient {
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
      Uri u = r.getUrl();
      if ("lightbody".equals(u.getScheme())) { v.loadUrl(SITE); return true; }
      String chemin = u.getPath() == null ? "" : u.getPath();
      if (HOTE.equals(u.getHost()) && chemin.startsWith("/LightBODY") && !chemin.contains("/installer")) return false;
      try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignore) { }
      return true;
    }

    @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
      if (!r.isForMainFrame()) return;
      // tout premier lancement sans réseau (ensuite l'appli marche hors ligne)
      v.loadDataWithBaseURL(null, "<!doctype html><meta name=viewport content='width=device-width'><body style='margin:0;height:100vh;display:grid;place-content:center;text-align:center;gap:14px;background:#0b0814;color:#f2edff;font:16px sans-serif;padding:0 30px'>"
          + "<b style='font-size:22px'>Pas de connexion</b><span>Il faut internet une seule fois, au premier lancement.</span><a href='lightbody:encore' style='background:#b38bff;color:#12091f;padding:16px;border-radius:16px;font-weight:700;text-decoration:none'>Réessayer</a>", "text/html", "utf-8", null);
    }

    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { recreate(); return true; }
  }

  private final class Chrome extends WebChromeClient {
    @Override public void onPermissionRequest(PermissionRequest r) {
      boolean video = false;
      for (String x : r.getResources()) video |= PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(x);
      if (!video || !HOTE.equals(r.getOrigin().getHost())) { r.deny(); return; }
      if (a(Manifest.permission.CAMERA)) { r.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE }); return; }
      demandeCamera = r;
      requestPermissions(new String[] { Manifest.permission.CAMERA }, P_CAMERA_DIRECT);
    }

    @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
      if (choix != null) choix.onReceiveValue(null);
      choix = cb;
      photo = null;
      boolean image = false;
      for (String t : p.getAcceptTypes()) image |= t != null && t.startsWith("image");
      if (image && p.isCaptureEnabled()) prendrePhoto(); else choisirFichier(image);
      return true;
    }
  }

  private void choisirFichier(boolean image) {
    Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(image ? "image/*" : "*/*"), menu = Intent.createChooser(i, image ? "Photo" : "Fichier");
    if (image && a(Manifest.permission.CAMERA)) menu.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] { intentPhoto() });
    try { startActivityForResult(menu, R_FICHIER); } catch (ActivityNotFoundException e) { rendre(null); }
  }

  private Intent intentPhoto() {
    File dossier = new File(getCacheDir(), "photos");
    dossier.mkdirs();
    File[] vieux = dossier.listFiles();
    if (vieux != null) for (File f : vieux) f.delete();
    photoFichier = new File(dossier, "photo-" + System.currentTimeMillis() + ".jpg");
    photo = FichierProvider.uri(photoFichier);
    Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, photo).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
    i.setClipData(ClipData.newRawUri("photo", photo));
    return i;
  }

  private void prendrePhoto() {
    if (!a(Manifest.permission.CAMERA)) { requestPermissions(new String[] { Manifest.permission.CAMERA }, P_CAMERA_PHOTO); return; }
    try { startActivityForResult(intentPhoto(), R_PHOTO); } catch (ActivityNotFoundException | SecurityException e) { choisirFichier(true); }
  }

  private void rendre(Uri[] u) { if (choix != null) { choix.onReceiveValue(u); choix = null; } }

  @Override public void onRequestPermissionsResult(int code, String[] noms, int[] res) {
    boolean ok = res.length > 0 && res[0] == PackageManager.PERMISSION_GRANTED;
    if (code == P_PAS) { if (ok) pas.demarrer(x -> envoyerPas()); else envoyerPas(); }
    else if (code == P_SANTE) envoyerPas();
    else if (code == P_NOTIF) js("window.lbNotif && lbNotif('" + etatNotif() + "')");
    else if (code == P_CAMERA_PHOTO) { if (ok) prendrePhoto(); else choisirFichier(true); }
    else if (code == P_CAMERA_DIRECT && demandeCamera != null) { if (ok) demandeCamera.grant(new String[] { PermissionRequest.RESOURCE_VIDEO_CAPTURE }); else demandeCamera.deny(); demandeCamera = null; }
  }

  @Override protected void onActivityResult(int code, int res, Intent data) {
    if (code == R_SOURCES) { if (Build.VERSION.SDK_INT >= 26 && getPackageManager().canRequestPackageInstalls()) installer(); return; }
    boolean photoPrise = photo != null && photoFichier != null && photoFichier.length() > 0;
    if (code == R_PHOTO) rendre(res == RESULT_OK && photoPrise ? new Uri[] { photo } : null);
    else if (code == R_FICHIER) {
      Uri u = data == null ? null : data.getData();
      rendre(res != RESULT_OK ? null : u != null ? new Uri[] { u } : photoPrise ? new Uri[] { photo } : null);
    } else if (code == R_ENREGISTRER && res == RESULT_OK && data != null && data.getData() != null && aEnregistrer != null) {
      try (OutputStream o = getContentResolver().openOutputStream(data.getData(), "wt")) { o.write(aEnregistrer.getBytes(StandardCharsets.UTF_8)); dire("Sauvegarde enregistrée"); }
      catch (Exception e) { dire("Enregistrement impossible"); }
    }
    if (code == R_ENREGISTRER) aEnregistrer = null;
  }
}
