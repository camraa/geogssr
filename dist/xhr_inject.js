// xhr_inject.js - runs in MAIN world. Hooks fetch + XHR and reposts every
// response body so content.js can parse round coordinates out of it.
// Also discovers the game's map placement function and bridges it out.

(function () {
  if (window.__ppXhrHooked) return;
  window.__ppXhrHooked = true;

  var XHR = XMLHttpRequest.prototype;
  var open = XHR.open;
  var send = XHR.send;

  XHR.open = function (method, url) {
    this._ppMethod = method;
    this._ppUrl = url;
    return open.apply(this, arguments);
  };

  XHR.send = function () {
    var self = this;
    this.addEventListener("load", function () {
      try {
        window.postMessage(
          { __ppSource: "xhr", __ppUrl: String(self._ppUrl || ""), __ppData: self.responseText },
          "*"
        );
      } catch (e) {}
    });
    return send.apply(this, arguments);
  };

  var origFetch = window.fetch;
  if (origFetch) {
    window.fetch = function () {
      return origFetch.apply(this, arguments).then(function (response) {
        try {
          response.clone().text().then(function (text) {
            window.postMessage(
              { __ppSource: "fetch", __ppUrl: String(response.url || ""), __ppData: text },
              "*"
            );
          }).catch(function () {});
        } catch (e) {}
        return response;
      });
    };
  }

  // Walk the React fiber tree in MAIN world (content.js can't) and find the
  // marker-setter. Re-post it every second so content.js stays current.
  var CANDIDATES = [
    "onMarkerLocationChanged", "onMapClick", "onLocationChange",
    "onGuessLocationChanged", "onMarkerChange", "onPinChange",
    "setMarker", "setMarkerLocation", "onSelectLocation", "onMapClicked"
  ];

  var foundSetter = null;

  function scanFiber(fiber, depth) {
    if (!fiber || depth > 60) return null;
    try {
      var props = fiber.memoizedProps;
      if (props && typeof props === "object") {
        for (var i = 0; i < CANDIDATES.length; i++) {
          var n = CANDIDATES[i];
          if (typeof props[n] === "function") return props[n];
        }
      }
    } catch (e) {}
    var child = null;
    try { child = fiber.child; } catch (e) {}
    while (child) {
      var r = scanFiber(child, depth + 1);
      if (r) return r;
      try { child = child.sibling; } catch (e) { child = null; }
    }
    return null;
  }

  function findRoots() {
    var roots = [];
    var nodes = document.querySelectorAll("div, canvas, section, main, [class*='guess'], [class*='map']");
    var seen = [];
    for (var i = 0; i < nodes.length && i < 6000; i++) {
      var el = nodes[i];
      var keys = Object.keys(el);
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j];
        if (k.indexOf("__reactFiber$") === 0 || k.indexOf("__reactInternalInstance$") === 0 || k.indexOf("__reactContainer$") === 0) {
          var top = el[k];
          var guard = 0;
          while (top && top.return && guard < 300) { top = top.return; guard++; }
          if (top && seen.indexOf(top) === -1) { seen.push(top); roots.push(top); }
          break;
        }
      }
    }
    return roots;
  }

  function sweep() {
    if (foundSetter) return;
    var roots = findRoots();
    for (var i = 0; i < roots.length; i++) {
      var s = scanFiber(roots[i], 0);
      if (s) {
        foundSetter = s;
        try {
          window.postMessage({ __ppMapSetter: true }, "*");
          // A function can't cross postMessage; expose it on a page global the
          // content script reads through a DOM event instead.
          window.__ppSetter = s;
        } catch (e) {}
        return;
      }
    }
  }

  setInterval(sweep, 1000);

  // --- Google Maps instance bridge --------------------------------------
  // Hook the Map constructor so we hold the live instance, then expose a
  // placement function that projects the coordinate to a pixel and clicks it.
  var mapInstance = null;

  function hookGmaps() {
    var g = window.google;
    if (!g || !g.maps || !g.maps.Map || g.maps.Map.__ppGmHooked) return;
    var OrigMap = g.maps.Map;
    var HookedMap = function () {
      var inst = new (Function.prototype.bind.apply(OrigMap, [null].concat([].slice.call(arguments))))();
      mapInstance = inst;
      return inst;
    };
    HookedMap.prototype = OrigMap.prototype;
    try { Object.setPrototypeOf(HookedMap, OrigMap); } catch (e) {}
    HookedMap.__ppGmHooked = true;
    try { g.maps.Map = HookedMap; } catch (e) {}
  }

  setInterval(hookGmaps, 300);

  window.addEventListener("pp-gm-place", function (ev) {
    var d = ev.detail || {};
    if (!mapInstance || typeof d.lat !== "number") return;
    try {
      var g = window.google;
      var P = g.maps.OverlayView;
      var ov = new P();
      ov.onAdd = function () {};
      ov.draw = function () {};
      ov.onRemove = function () {};
      ov.setMap(mapInstance);
      var proj = ov.getProjection();
      if (!proj) { ov.setMap(null); return; }
      var ll = new g.maps.LatLng(d.lat, d.lng);
      var px = proj.fromLatLngToContainerPixel(ll);
      ov.setMap(null);
      if (!px) return;
      var div = mapInstance.getDiv();
      if (!div) return;
      var rect = div.getBoundingClientRect();
      var cx = rect.left + px.x;
      var cy = rect.top + px.y;
      var opts = { clientX: cx, clientY: cy, bubbles: true, cancelable: true, view: window, buttons: 1 };

      // Google Maps binds its click handlers on the .gm-style / overlay pane
      // elements, not on getDiv() itself. Find the deepest element at the
      // target pixel and dispatch there so the listener actually receives it.
      var target = document.elementFromPoint(cx, cy) || div;
      target.dispatchEvent(new MouseEvent("mousedown", opts));
      target.dispatchEvent(new MouseEvent("mouseup", opts));
      target.dispatchEvent(new MouseEvent("click", opts));

      // Also fire on the div itself as a belt-and-braces path.
      if (target !== div) {
        div.dispatchEvent(new MouseEvent("mousedown", opts));
        div.dispatchEvent(new MouseEvent("mouseup", opts));
        div.dispatchEvent(new MouseEvent("click", opts));
      }
    } catch (e) {}
  });
  window.addEventListener("pp-gm-dot", function (ev) {
    var d = ev.detail || {};
    if (!mapInstance || typeof d.lat !== "number") return;
    try {
      var g = window.google;
      var P = g.maps.OverlayView;
      var ov = new P();
      ov.onAdd = function () {
        var div = document.createElement("div");
        div.style.cssText = [
          "position:absolute",
          "width:14px",
          "height:14px",
          "margin:-7px 0 0 -7px",
          "background:#ff2d2d",
          "border:2px solid #fff",
          "border-radius:50%",
          "box-shadow:0 0 6px rgba(255,45,45,0.9)",
          "pointer-events:none"
        ].join(";");
        this.__ppDot = div;
        var panes = ov.getPanes();
        if (panes && panes.overlayLayer) panes.overlayLayer.appendChild(div);
      };
      ov.draw = function () {
        var pr = ov.getProjection();
        if (!pr || !this.__ppDot) return;
        var px = pr.fromLatLngToDivPixel(new g.maps.LatLng(d.lat, d.lng));
        if (px) {
          this.__ppDot.style.left = px.x + "px";
          this.__ppDot.style.top = px.y + "px";
        }
      };
      ov.onRemove = function () {
        if (this.__ppDot && this.__ppDot.parentNode) this.__ppDot.parentNode.removeChild(this.__ppDot);
      };
      ov.setMap(mapInstance);
      window.__ppDotOverlay = ov;
    } catch (e) {}
  });

  window.addEventListener("pp-gm-dot-clear", function () {
    try {
      if (window.__ppDotOverlay) {
        window.__ppDotOverlay.setMap(null);
        window.__ppDotOverlay = null;
      }
    } catch (e) {}
  });

  // --- Street View panorama bridge --------------------------------------
  // Hook the panorama constructor so we hold the live instance and can drive
  // human-looking pan / zoom motion during auto-play.
  var panoInstance = null;

  function hookPano() {
    var g = window.google;
    if (!g || !g.maps) return;
    var Orig = g.maps.StreetViewPanorama;
    if (!Orig || Orig.__ppPanoHooked) return;
    var Hooked = function () {
      var inst = new (Function.prototype.bind.apply(Orig, [null].concat([].slice.call(arguments))))();
      panoInstance = inst;
      return inst;
    };
    Hooked.prototype = Orig.prototype;
    try { Object.setPrototypeOf(Hooked, Orig); } catch (e) {}
    Hooked.__ppPanoHooked = true;
    try { g.maps.StreetViewPanorama = Hooked; } catch (e) {}
  }

  setInterval(hookPano, 400);

  // Fallback discovery: the panorama element carries the instance on a few
  // internal props, and getPov/setPov are the only methods we need.
  function findPano() {
    if (panoInstance && typeof panoInstance.setPov === "function") return panoInstance;
    var nodes = document.querySelectorAll("div[class*='widget-scene'], div[class*='canvas'], .gm-style");
    for (var i = 0; i < nodes.length; i++) {
      var keys = Object.keys(nodes[i]);
      for (var j = 0; j < keys.length; j++) {
        if (keys[j].indexOf("__reactFiber$") !== 0) continue;
        var f = nodes[i][keys[j]];
        var guard = 0;
        while (f && guard < 40) {
          try {
            var p = f.memoizedProps;
            if (p) {
              for (var k in p) {
                var v = p[k];
                if (v && typeof v === "object" && typeof v.setPov === "function" && typeof v.getPov === "function") {
                  panoInstance = v;
                  return v;
                }
              }
            }
          } catch (e) {}
          f = f.return;
          guard++;
        }
      }
    }
    return null;
  }

  // Human motion step: jittered yaw / pitch drift plus occasional zoom.
  // Every value is randomised so a replay never shows a mechanical pattern.
  window.addEventListener("pp-human-step", function (ev) {
    var d = ev.detail || {};
    var pano = findPano();
    if (!pano) return;
    try {
      var pov = pano.getPov() || { heading: 0, pitch: 0, zoom: 1 };
      var heading = (pov.heading || 0) + (d.yaw || 0) * (0.4 + Math.random() * 0.6);
      var pitch = (pov.pitch || 0) + (d.pitch || 0) * (0.3 + Math.random() * 0.5);
      // Clamp pitch the way a human head movement would stay level-ish.
      if (pitch > 22) pitch = 22 - Math.random() * 6;
      if (pitch < -18) pitch = -18 + Math.random() * 6;

      var zoom = pov.zoom == null ? 1 : pov.zoom;
      if (d.zoom) {
        zoom = zoom >= 2 ? zoom - 1 : zoom + 1;
        if (zoom > 3) zoom = 3;
        if (zoom < 0) zoom = 0;
      }

      pano.setPov({ heading: heading, pitch: pitch, zoom: zoom });

      // Occasional tiny forward nudge toward the visible road, which reads as
      // a player advancing rather than sitting still.
      if (Math.random() < 0.25 && typeof pano.getPosition === "function") {
        var pos = pano.getPosition();
        if (pos) {
          var g = window.google;
          var lat = pos.lat() + (Math.random() - 0.5) * 0.00012;
          var lng = pos.lng() + (Math.random() - 0.5) * 0.00012;
          pano.setPosition(new g.maps.LatLng(lat, lng));
        }
      }
    } catch (e) {}
  });
})();
