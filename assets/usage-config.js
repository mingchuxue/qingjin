/* Operator-owned deployment configuration only. Never put an admin secret here.
 * Empty endpoint => no requests, no anonymous ID and no collection.
 * Set only after HTTPS deployment, logging/retention/privacy review and testing.
 */
window.QINGJIN_USAGE_CONFIG = Object.freeze({ endpoint: '', operator: '', privacyVersion: '1' });
