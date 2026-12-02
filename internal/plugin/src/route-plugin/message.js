  let messageTimer;

  /**
   * Shows text on the MFD for a few seconds, and logs it: after
   * "SkyDemonConnect: ", unless whole, for a text that names
   * SkyDemonConnect itself.
   */
  function message(text, isError, whole) {
    console[isError ? "error" : "log"]("[SkyDemonConnect] " + text);

    let el = document.getElementById("skydemon-connect-message");
    if (!el) {
      el = document.createElement("div");
      el.id = "skydemon-connect-message";
      el.style.cssText = [
        "position:absolute",
        "left:50%",
        "top:7%",
        "transform:translateX(-50%)",
        "max-width:80%",
        "padding:6px 14px",
        "background:rgba(0,0,0,0.85)",
        "border:2px solid",
        "font-size:22px",
        "font-family:Roboto, sans-serif",
        "text-align:center",
        "z-index:10000",
        "pointer-events:none",
      ].join(";");
      document.body.appendChild(el);
    }

    el.style.borderColor = el.style.color = isError ? "#ffff00" : "#00ffff";
    el.textContent = whole ? text : "SkyDemonConnect: " + text;
    el.style.display = "block";
    clearTimeout(messageTimer);
    messageTimer = setTimeout(() => {
      el.style.display = "none";
    }, MESSAGE_MS);
  }
