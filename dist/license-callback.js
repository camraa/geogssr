// license-callback.js — receives ?session=...&hwid=... from the license server
// after the Google OAuth round trip, stores it, then closes itself.

(() => {
  const title = document.getElementById("title");
  const msg = document.getElementById("msg");
  const hwidLine = document.getElementById("hwidLine");

  function fail(text) {
    title.textContent = "Sign-in failed";
    title.className = "bad";
    msg.textContent = text;
  }

  const params = new URLSearchParams(window.location.search);
  const session = params.get("session");
  const hwid = params.get("hwid");

  if (!session) {
    fail("No session token in the callback URL. Close this tab and try again from the extension popup.");
    return;
  }

  // The background service worker owns the storage writes; messaging it keeps
  // one writer for the session instead of racing the content script.
  chrome.runtime.sendMessage(
    { type: "pp-license-session", session: session, hwid: hwid || "" },
    (resp) => {
      if (chrome.runtime.lastError) {
        fail(chrome.runtime.lastError.message || "Extension messaging failed.");
        return;
      }
      if (!resp || !resp.ok) {
        fail((resp && resp.error) || "Could not store the session.");
        return;
      }

      title.textContent = "Signed in";
      title.className = "ok";
      msg.textContent = "Account linked. Plan: " + (resp.plan || "free") +
        " — remaining guesses: " + (resp.remaining == null ? "?" : resp.remaining);
      if (hwid) {
        hwidLine.innerHTML = "HWID <code>" + hwid.slice(0, 24) + "…</code>";
      }

      setTimeout(() => window.close(), 2200);
    }
  );
})();
