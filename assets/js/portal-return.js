(function () {
  // Pages opened from the Member Portal carry ?returnTo=clubhouse (or the older ?returnTo=hub):
  // their home logo links back to the portal, which is now the Clubhouse.
  const returnTo = new URLSearchParams(window.location.search).get("returnTo");
  if (returnTo !== "hub" && returnTo !== "clubhouse") return;

  document.querySelectorAll("a[href]").forEach((link) => {
    const destination = new URL(link.href, window.location.href);
    if (destination.origin !== window.location.origin || !/\/index\.html$/.test(destination.pathname)) return;

    link.href = "/clubhouse/";
    link.setAttribute("aria-label", "Back to the Member Portal");
    link.title = "Back to the Member Portal";

    const image = link.querySelector("img");
    if (image) image.alt = "Back to the Member Portal";
  });
})();
