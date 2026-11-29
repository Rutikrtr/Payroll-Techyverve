// Builds the native Payverve Android app (Capacitor shell around the live site, native GPS + camera).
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

fs.writeFileSync(path.join(PROJECT, "local.properties"), "sdk.dir=" + ANDROID_HOME.split(path.sep).join("/") + "\n");
run(path.join(PROJECT, "gradlew.bat"), ["assembleRelease", "--no-daemon", "-q"], PROJECT);

const BT = path.join(ANDROID_HOME, "build-tools", fs.readdirSync(path.join(ANDROID_HOME, "build-tools")).sort().pop());
const unsigned = path.join(PROJECT, "app", "build", "outputs", "apk", "release", "app-release-unsigned.apk");
const aligned = path.join(PROJECT, "app-release-aligned.apk");
const signed = path.join(__dirname, "..", "public", "downloads", "techyverve.apk");
run(path.join(BT, "zipalign.exe"), ["-p", "-f", "4", unsigned, aligned], PROJECT);
run(path.join(BT, "apksigner.bat"), ["sign", "--ks", KEYSTORE, "--ks-key-alias", "techyverve", "--ks-pass", `pass:${password}`, "--key-pass", `pass:${password}`, "--out", signed, aligned], PROJECT);
run(path.join(BT, "apksigner.bat"), ["verify", signed], PROJECT);
fs.rmSync(signed + ".idsig", { force: true });
console.log("APK:", signed, fs.statSync(signed).size, "bytes");
