  // ---- SkyDemonConnect's notices -----------------------------------------

  /**
   * Shows what SkyDemonConnect tells the pilot while MSFS runs, in place
   * of its tray's balloons, as its answers for the route carry it, see
   * noticesOf: each new one once, as a notification, news for a while, a
   * warning until dismissed, under NOTICE_TITLE. SkyDemonConnect is told
   * the highest ID up to which all were shown, see query, and drops those:
   * so each is shown once, also should the app load anew. One that can't
   * be shown, e.g. without the EFB's notifications, isn't tried again,
   * nor told as shown, nor any after it: the tray tells them once MSFS
   * closes.
   */
  class PcNotices {
    /** @param {(text: string, style: string, title?: string) => unknown} notify */
    constructor(notify) {
      this.notify = notify;
      // seen is the highest ID up to which all were shown, 0 for none;
      // tried those shown or that couldn't be, and shown those shown,
      // above seen.
      this.seen = 0;
      /** @type {Set<number>} */
      this.tried = new Set();
      /** @type {Set<number>} */
      this.shown = new Set();
    }

    /**
     * Shows the notices of an answer not tried yet, the oldest first, and
     * returns whether it showed one.
     * @param {ServerNotice[]} notices
     */
    takeIn(notices) {
      let showed = false;
      let all = true;
      const fresh = notices
        .filter((n) => n.id > this.seen)
        .sort((a, b) => a.id - b.id);
      for (const n of fresh) {
        if (!this.tried.has(n.id)) {
          this.tried.add(n.id);
          const ok = n.warning
            ? this.notify(n.text, "warning", NOTICE_TITLE)
            : this.notify(n.text, "info");
          if (ok) {
            this.shown.add(n.id);
            showed = true;
          }
        }
        all = all && this.shown.has(n.id);
        if (all) {
          this.seen = n.id;
        }
      }
      return showed;
    }

    /**
     * What a poll tells SkyDemonConnect of the notices shown, see
     * routeUrl: seen, "" before one was shown.
     */
    query() {
      return this.seen > 0 ? "&seen=" + queryValue(String(this.seen)) : "";
    }
  }
