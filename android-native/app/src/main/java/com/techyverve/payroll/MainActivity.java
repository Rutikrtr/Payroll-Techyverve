package com.techyverve.payroll;

import android.os.Bundle;
import android.os.SystemClock;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Splash: app icon on the wine background, kept until the app page has loaded (at most 3 seconds).
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        final long started = SystemClock.uptimeMillis();
        splash.setKeepOnScreenCondition(() -> {
            if (SystemClock.uptimeMillis() - started > 3000) return false;
            return getBridge() == null || getBridge().getWebView() == null || getBridge().getWebView().getProgress() < 100;
        });
        registerPlugin(PrinterPlugin.class); // window.print() → Android print / Save as PDF
        registerPlugin(LocationCheckPlugin.class); // is GPS on + "Turn on location" dialog
        registerPlugin(UpdaterPlugin.class); // in-app update: download the new APK and open the installer
        super.onCreate(savedInstanceState);
    }
}
