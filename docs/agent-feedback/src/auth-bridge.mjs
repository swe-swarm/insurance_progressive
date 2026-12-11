// Popup redirect target for MSAL v5: hands the sign-in response back to the
// Revision Library window that opened the popup.
import {broadcastResponseToMainFrame} from '@azure/msal-browser/redirect-bridge';

broadcastResponseToMainFrame().catch((error) => {
  const status = document.getElementById('status');
  if (status) status.textContent = `Sign-in could not be completed: ${error?.message ?? error}. Close this window and submit again.`;
});
