// Builds the native Payverve Android app: the whole web app bundled inside (works without the website),
// native GPS, camera and print. Outputs a signed APK to share and a signed AAB for the Play Store.
// Same package id and signing key as the earlier app, so it installs as an update.
// Usage: npx vite build && npx cap sync android && node android/build-native.cjs
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(process.env.USERPROFILE, ".techyverve-android");
const JAVA_HOME = path.join(ROOT, fs.readdirSync(ROOT).find((d) => d.startsWith("jdk-17")));
const ANDROID_HOME = path.join(ROOT, "sdk");
const PROJECT = path.join(__dirname, "..", "android-native");
const SIGNING = path.join(__dirname, "..", "..", "android-signing"); // kept outside the repo
const KEYSTORE = path.join(SIGNING, "techyverve-release.keystore");
const password = fs.readFileSync(path.join(SIGNING, "KEYSTORE-PASSWORD.txt"), "utf8").match(/password: (\S+)/)[1];
const env = { ...process.env, JAVA_HOME, ANDROID_HOME, ANDROID_SDK_ROOT: ANDROID_HOME, PATH: `${path.join(JAVA_HOME, "bin")};${process.env.PATH}` };
const run = (cmd, args, cwd) => execFileSync("cmd.exe", ["/c", cmd, ...args], { cwd, env, stdio: "inherit" });

// The website's download folder (holds the APK itself) must not be packed into the app.
fs.rmSync(path.join(PROJECT, "app", "src", "main", "assets", "public", "downloads"), { recursive: true, force: true });
fs.writeFileSync(path.join(PROJECT, "local.properties"), "sdk.dir=" + ANDROID_HOME.split(path.sep).join("/") + "\n");
const CHANNEL = process.env.CHANNEL === "testing" ? "testing" : "live";
const HOST = CHANNEL === "testing" ? "testing-payroll.techyverve.workers.dev" : "payroll.techyverve.workers.dev";
console.log("Channel:", CHANNEL);
run(path.join(PROJECT, "gradlew.bat"), ["assembleRelease", "bundleRelease", "--no-daemon", "-q", `-Pchannel=${CHANNEL}`], PROJECT);

const BT = path.join(ANDROID_HOME, "build-tools", fs.readdirSync(path.join(ANDROID_HOME, "build-tools")).sort().pop());
const unsigned = path.join(PROJECT, "app", "build", "outputs", "apk", "release", "app-release-unsigned.apk");
const aligned = path.join(PROJECT, "app-release-aligned.apk");
const signed = path.join(__dirname, "..", "public", "downloads", "techyverve.apk");
run(path.join(BT, "zipalign.exe"), ["-p", "-f", "4", unsigned, aligned], PROJECT);
run(path.join(BT, "apksigner.bat"), ["sign", "--ks", KEYSTORE, "--ks-key-alias", "techyverve", "--ks-pass", `pass:${password}`, "--key-pass", `pass:${password}`, "--out", signed, aligned], PROJECT);
run(path.join(BT, "apksigner.bat"), ["verify", signed], PROJECT);
fs.rmSync(signed + ".idsig", { force: true });
console.log("APK:", signed, fs.statSync(signed).size, "bytes");

// In-app updates: the app reads this file to offer "Update now" (notes and required-version in android/release.json).
const gradle = fs.readFileSync(path.join(PROJECT, "app", "build.gradle"), "utf8");
const release = JSON.parse(fs.readFileSync(path.join(__dirname, "release.json"), "utf8"));
const version = {
  versionCode: Number(gradle.match(/versionCode (\d+)/)[1]),
  versionName: gradle.match(/versionName "([^"]+)"/)[1],
  url: `https://${HOST}/downloads/techyverve.apk`,
  notes: release.notes || "",
  minVersionCode: Number(release.minVersionCode) || 0,
};
fs.writeFileSync(path.join(__dirname, "..", "public", "downloads", "app-version.json"), JSON.stringify(version, null, 2) + "\n");
console.log("Version file:", version.versionName, "(" + version.versionCode + ")");

// Play Store upload bundle, signed with the same key (outside the repo, next to the keystore).
const aab = path.join(PROJECT, "app", "build", "outputs", "bundle", "release", "app-release.aab");
const aabOut = path.join(SIGNING, CHANNEL === "testing" ? "payverve-testing.aab" : "payverve-playstore.aab");
fs.copyFileSync(aab, aabOut);
run(path.join(JAVA_HOME, "bin", "jarsigner.exe"), ["-keystore", KEYSTORE, "-storepass", password, "-keypass", password, "-sigalg", "SHA256withRSA", "-digestalg", "SHA-256", aabOut, "techyverve"], PROJECT);
console.log("AAB:", aabOut, fs.statSync(aabOut).size, "bytes");
