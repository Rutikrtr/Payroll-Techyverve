package com.techyverve.payroll;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.net.Uri;
import android.provider.Settings;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.common.api.ResolvableApiException;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.LocationSettingsRequest;
import com.google.android.gms.location.Priority;

/** Is the phone's location (GPS) switched on, is it allowed for the app, and ask Android to switch it on. */
@CapacitorPlugin(name = "LocationCheck")
public class LocationCheckPlugin extends Plugin {
    private boolean gpsOn() {
        LocationManager lm = (LocationManager) getContext().getSystemService(Context.LOCATION_SERVICE);
        return lm != null && LocationManagerCompat.isLocationEnabled(lm);
    }
    private String permission() {
        Context c = getContext();
        if (ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) return "precise";
        if (ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED) return "approximate";
        return "denied";
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        r.put("enabled", gpsOn());
        r.put("permission", permission());
        call.resolve(r);
    }

    /** Shows Google's "Turn on location" popup (one tap). Falls back to the Location settings screen. */
    @PluginMethod
    public void enable(PluginCall call) {
        if (gpsOn()) { call.resolve(); return; }
        LocationRequest req = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000).build();
        LocationSettingsRequest settings = new LocationSettingsRequest.Builder().addLocationRequest(req).setAlwaysShow(true).build();
        LocationServices.getSettingsClient(getActivity()).checkLocationSettings(settings)
            .addOnSuccessListener(r -> call.resolve())
            .addOnFailureListener(e -> {
                try {
                    if (e instanceof ResolvableApiException) ((ResolvableApiException) e).startResolutionForResult(getActivity(), 7101);
                    else getActivity().startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS));
                } catch (Exception ex) {
                    try { getActivity().startActivity(new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)); } catch (Exception ignored) { }
                }
                call.resolve();
            });
    }

    /** The app's own settings page, for when location permission was blocked ("Don't allow" twice). */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", getContext().getPackageName(), null));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }
}
