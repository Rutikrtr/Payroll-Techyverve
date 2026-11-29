package com.techyverve.payroll;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * In-app update: downloads the new APK into the app's cache (progress for the JS side), then opens Android's
 * installer. Same package and signing key, so it installs over the current app and keeps the login.
 */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {
    private volatile String status = "idle"; // idle | downloading | ready | error
    private volatile int pct = 0;
    private volatile String error = "";

    private File apk() {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return new File(dir, "payverve-update.apk");
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || !url.startsWith("https://")) { call.reject("Bad update link"); return; }
        if ("downloading".equals(status)) { call.resolve(); return; }
        status = "downloading"; pct = 0; error = "";
        new Thread(() -> {
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(15000); c.setReadTimeout(30000);
                c.connect();
                if (c.getResponseCode() != 200) throw new Exception("Server said " + c.getResponseCode());
                long total = c.getContentLengthLong();
                File out = apk(); File tmp = new File(out.getPath() + ".part");
                try (InputStream in = c.getInputStream(); OutputStream os = new FileOutputStream(tmp)) {
                    byte[] buf = new byte[64 * 1024]; long done = 0; int n;
                    while ((n = in.read(buf)) > 0) {
                        os.write(buf, 0, n); done += n;
                        if (total > 0) pct = (int) Math.min(99, done * 100 / total);
                    }
                }
                if (tmp.length() < 1024 * 1024) throw new Exception("Download incomplete");
                if (out.exists()) out.delete();
                if (!tmp.renameTo(out)) throw new Exception("Couldn't save the update");
                pct = 100; status = "ready";
            } catch (Exception e) {
                error = e.getMessage() == null ? "Download failed" : e.getMessage(); status = "error";
            } finally { if (c != null) c.disconnect(); }
        }).start();
        call.resolve();
    }

    @PluginMethod
    public void progress(PluginCall call) {
        JSObject r = new JSObject();
        r.put("status", status); r.put("pct", pct); r.put("error", error);
        call.resolve(r);
    }

    /** Android 8+: the user allows "install unknown apps" for Payverve once. */
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(r);
    }

    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 26) {
            Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
        }
        call.resolve();
    }

    @PluginMethod
    public void install(PluginCall call) {
        File f = apk();
        if (!f.exists()) { call.reject("Update not downloaded"); return; }
        Context ctx = getContext();
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", f);
        Intent i = new Intent(Intent.ACTION_VIEW);
        i.setDataAndType(uri, "application/vnd.android.package-archive");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i);
        call.resolve();
    }

    /** Who installed the app: "com.android.vending" means Google Play (it updates the app itself). */
    @PluginMethod
    public void installer(PluginCall call) {
        String who = null;
        try {
            Context ctx = getContext();
            if (Build.VERSION.SDK_INT >= 30) who = ctx.getPackageManager().getInstallSourceInfo(ctx.getPackageName()).getInstallingPackageName();
            else who = ctx.getPackageManager().getInstallerPackageName(ctx.getPackageName());
        } catch (Exception ignored) { }
        JSObject r = new JSObject();
        r.put("name", who == null ? "" : who);
        call.resolve(r);
    }
}
