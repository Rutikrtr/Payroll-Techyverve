package com.techyverve.payroll;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PrinterPlugin.class); // window.print() → Android print / Save as PDF
        registerPlugin(LocationCheckPlugin.class); // is GPS on + "Turn on location" dialog
        super.onCreate(savedInstanceState);
    }
}
