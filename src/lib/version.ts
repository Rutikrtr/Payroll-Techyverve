declare const __SITE_HOST__: string;
declare const __CHANNEL__: string;
declare const __APP_VERSION__: string;

/** Host of this site ("payroll.techyverve.workers.dev", or the testing link). */
export const SITE_HOST = __SITE_HOST__;
/** "live" or "testing". */
export const CHANNEL = __CHANNEL__;
export const IS_TESTING = CHANNEL === "testing";
/** Product version shown to users, e.g. "1.0". */
export const APP_VERSION = __APP_VERSION__;
