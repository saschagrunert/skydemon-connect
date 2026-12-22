  // The MFD shows one text at a time, hidden MESSAGE_MS after the last
  // one shown. Each stays at least MESSAGE_HOLD_MS, e.g. that
  // SkyDemonConnect is back before that it was updated, in the same
  // answer: those that come meanwhile wait in waitingMessages, each once,
  // as it came last, MAX_WAITING_MESSAGES at most, of which a newer one
  // drops the oldest that isn't a warning, else the oldest. shownMessage
  // is the text shown, which comes again only after others waiting.
  let messageTimer;
  let holdingMessage = false;
  let shownMessage = "";
  const waitingMessages = [];

  /**
   * Shows text on the MFD for a few seconds, and logs it: after
   * "SkyDemonConnect: ", unless whole, for a text that names
   * SkyDemonConnect itself. It waits while the text shown is held, see
   * showMessage.
   */
  function message(text, isError, whole) {
    console[isError ? "error" : "log"]("[SkyDemonConnect] " + text);
    const m = {
      text: whole ? text : "SkyDemonConnect: " + text,
      isError: !!isError,
    };
    if (!holdingMessage) {
      showMessage(m);
      return;
    }
    const again = waitingMessages.findIndex((w) => w.text === m.text);
    if (again >= 0) {
      waitingMessages.splice(again, 1);
    } else if (m.text === shownMessage && waitingMessages.length === 0) {
      return;
    }
    waitingMessages.push(m);
    if (waitingMessages.length > MAX_WAITING_MESSAGES) {
      const info = waitingMessages.findIndex((w) => !w.isError);
      waitingMessages.splice(info >= 0 ? info : 0, 1);
    }
  }

  /**
   * Shows m, a text of message's, at once, and holds it for
   * MESSAGE_HOLD_MS: then the next waiting is shown.
   */
  function showMessage(m) {
    let el = document.getElementById("skydemon-connect-message");
    if (!el) {
      // In a row as wide as the page, which centres it: a box placed by
      // its left edge at the middle would get half the page at most.
      const row = document.createElement("div");
      row.style.cssText = [
        "position:absolute",
        "left:0",
        "right:0",
        "top:7%",
        "display:flex",
        "justify-content:center",
        "z-index:10000",
        "pointer-events:none",
      ].join(";");
      document.body.appendChild(row);
      el = document.createElement("div");
      el.id = "skydemon-connect-message";
      el.style.cssText = [
        "box-sizing:border-box",
        "max-width:66%",
        "padding:6px 14px",
        "background:rgba(0,0,0,0.85)",
        "border:2px solid",
        "font-size:22px",
        "font-family:Roboto, sans-serif",
        "text-align:center",
      ].join(";");
      row.appendChild(el);
    }

    el.style.borderColor = el.style.color = m.isError ? "#ffff00" : "#00ffff";
    el.textContent = m.text;
    el.style.display = "block";
    shownMessage = m.text;
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      el.style.display = "none";
    }, MESSAGE_MS);
    holdingMessage = true;
    setTimeout(() => {
      holdingMessage = false;
      const next = waitingMessages.shift();
      if (next) {
        showMessage(next);
      }
    }, MESSAGE_HOLD_MS);
  }

  /**
   * Drops the texts waiting, see message, as a flight is left: they are
   * of that flight. The one shown hides as usual.
   */
  function dropMessages() {
    waitingMessages.length = 0;
  }

  /**
   * Drops text, as given to message, should it still wait to be shown:
   * e.g. what to do, once done, see tapText.
   * @param {string} text
   */
  function dropMessage(text) {
    const at = waitingMessages.findIndex(
      (w) => w.text === "SkyDemonConnect: " + text,
    );
    if (at >= 0) {
      waitingMessages.splice(at, 1);
    }
  }

  /**
   * What the MFD says to do with a route named name, not loaded, as it
   * was saved before the flight, see SkyDemonConnectRoutePlugin.offer,
   * or failed for good, see its failed: tap the EFB app's button, Load,
   * see Sender.sendNewest, or, once the plugin gave the route up, Send to
   * avionics. After the text that says why, as the MFD's line has no room
   * for both.
   * @param {string} name
   * @param {string} [button]
   */
  function tapText(name, button = "Load") {
    return "To load " + name + ", tap " + button + " in the EFB";
  }
