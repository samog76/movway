/*
 * For WebViews that cannot put player_bridge.js in a source's frames.
 *
 * It runs in Movway's own page, the one around the source, after
 * player_bridge.js. It looks through the frames inside, takes up each page it
 * is allowed to reach, and works it from here. FrameLink arranges that it is
 * allowed to. ES5 and plain ASCII, like the bridge.
 */
(function () {
  "use strict";
  var door = window.MovwayTv;
  /** One for each page being worked: its document, its number, its channel. */
  var pages = [];
  var count = 0;

  function takeUp(frame, page) {
    var id = ++count;
    var port = {
      postMessage: function (text) {
        door.say("%KEY%", id, text);
      },
      onmessage: null,
    };
    pages.push({ document: page, id: id, port: port });
    movwayBridge(frame, port);
  }

  function isKnown(page) {
    for (var i = 0; i < pages.length; i++) if (pages[i].document === page) return true;
    return false;
  }

  /** Every frame can be counted and entered, whoever it belongs to; only its page may be out of reach. */
  function look(within) {
    for (var i = 0; i < within.length; i++) {
      var frame = within[i];
      try {
        var page = frame.document;
        if (page && page.documentElement && !isKnown(page)) takeUp(frame, page);
      } catch (e) {
        /* Another site's page, which this one may not touch. */
      }
      look(frame);
    }
  }

  function lookAgain() {
    // A page that has been left no longer has a window.
    pages = pages.filter(function (p) {
      return p.document.defaultView;
    });
    look(window);
  }

  /** Called by the app: what the remote asks of one page. */
  window.movwayObey = function (id, text) {
    for (var i = 0; i < pages.length; i++) {
      if (pages[i].id === id && pages[i].port.onmessage) pages[i].port.onmessage({ data: text });
    }
  };

  window.setInterval(lookAgain, 300);
})();
