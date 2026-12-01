import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import pkg from "./package.json";

// Two sites from one repo: "main" is the live site, "testing" is the test site (Cloudflare preview link).
// Cloudflare sets WORKERS_CI_BRANCH while building; the Android build passes CHANNEL=testing.
const LIVE = "payroll.techyverve.workers.dev";
const branch = process.env.WORKERS_CI_BRANCH || "";
const channel = process.env.CHANNEL || (branch && branch !== "main" ? "testing" : "live");
const host = process.env.SITE_HOST || (channel === "testing" ? `testing-${LIVE}` : LIVE);

export default defineConfig({
  plugins: [react()],
  define: {
    __SITE_HOST__: JSON.stringify(host),
    __CHANNEL__: JSON.stringify(channel),
    __APP_VERSION__: JSON.stringify(pkg.version.replace(/\.0$/, "")),
  },
});
