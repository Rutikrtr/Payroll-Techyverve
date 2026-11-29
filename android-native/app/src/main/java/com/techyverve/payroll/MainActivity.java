package com.techyverve.payroll;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PrinterPlugin.class); // window.print() → Android print / Save as PDF
        registerPlugin(LocationCheckPlugin.class); // is GPS on + "Turn on location" dialog
        registerPlugin(UpdaterPlugin.class); // in-app update: download the new APK and open the installer
        super.onCreate(savedInstanceState);
    }
}
