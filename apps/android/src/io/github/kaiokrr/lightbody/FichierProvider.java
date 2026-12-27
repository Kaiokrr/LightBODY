package io.github.kaiokrr.lightbody;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** Prête un fichier du cache privé, rien d'autre : la photo en cours à l'appareil photo (elle ne passe pas par la galerie), la mise à jour à l'installateur. */
public class FichierProvider extends ContentProvider {
  static Uri uri(File f) { return new Uri.Builder().scheme("content").authority("io.github.kaiokrr.lightbody.fichiers").appendPath(f.getName()).build(); }

  static File maj(Context c) { return new File(new File(c.getCacheDir(), "maj"), "maj.apk"); }

  private File fichier(Uri u) throws FileNotFoundException {
    String n = u.getLastPathSegment();
    if ("maj.apk".equals(n)) return maj(getContext());
    if (n == null || !n.matches("photo-\\d+\\.jpg")) throw new FileNotFoundException();
    return new File(new File(getContext().getCacheDir(), "photos"), n);
  }

  @Override public ParcelFileDescriptor openFile(Uri u, String mode) throws FileNotFoundException { return ParcelFileDescriptor.open(fichier(u), "maj.apk".equals(u.getLastPathSegment()) ? ParcelFileDescriptor.MODE_READ_ONLY : ParcelFileDescriptor.parseMode(mode)); }
  @Override public String getType(Uri u) { return "maj.apk".equals(u.getLastPathSegment()) ? "application/vnd.android.package-archive" : "image/jpeg"; }
  @Override public boolean onCreate() { return true; }
  @Override public Cursor query(Uri u, String[] cols, String s, String[] a, String o) {
    if (cols == null) cols = new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
    MatrixCursor c = new MatrixCursor(cols, 1);
    try {
      File f = fichier(u);
      Object[] l = new Object[cols.length];
      for (int i = 0; i < cols.length; i++) l[i] = OpenableColumns.DISPLAY_NAME.equals(cols[i]) ? f.getName() : OpenableColumns.SIZE.equals(cols[i]) ? (Object) f.length() : null;
      c.addRow(l);
    } catch (FileNotFoundException ignore) { }
    return c;
  }
  @Override public Uri insert(Uri u, ContentValues v) { return null; }
  @Override public int delete(Uri u, String s, String[] a) { return 0; }
  @Override public int update(Uri u, ContentValues v, String s, String[] a) { return 0; }
}
