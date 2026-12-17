(function () {
  // Clubhouse links carry ?returnTo=clubhouse. Keep the return path visible while
  // preserving the page's own navigation and content.
  const returnTo = new URLSearchParams(window.location.search).get("returnTo");
  if (returnTo !== "hub" && returnTo !== "clubhouse") return;

  const returnUrl = "/clubhouse/";
  document.querySelectorAll("a[href]").forEach((link) => {
    const destination = new URL(link.href, window.location.href);
    if (destination.origin !== window.location.origin || !/\/index\.html$/.test(destination.pathname)) return;

    link.href = returnUrl;
    link.setAttribute("aria-label", "Back to the Clubhouse");
    link.title = "Back to the Clubhouse";

    const image = link.querySelector("img");
    if (image) image.alt = "Back to the Clubhouse";
  });

  if (document.querySelector("[data-clubhouse-return]")) return;

  const link = document.createElement("a");
  link.href = returnUrl;
  link.textContent = "← Back to Clubhouse";
  link.setAttribute("data-clubhouse-return", "");
  link.setAttribute("aria-label", "Return to the Clubhouse");

  const nav = document.querySelector("nav.top-nav, nav[aria-label='Main navigation'], header nav");
  if (nav) {
    link.style.cssText = "display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:8px 12px;margin-left:auto;border:1px solid currentColor;border-radius:6px;color:inherit;font:inherit;text-decoration:none;white-space:nowrap;";
    nav.appendChild(link);
  } else {
    const bar = document.createElement("nav");
    bar.setAttribute("aria-label", "Clubhouse return");
    bar.style.cssText = "position:sticky;top:0;z-index:9999;display:flex;align-items:center;padding:8px 16px;background:#171717;color:#fff;border-bottom:1px solid #555;font:14px/1.4 system-ui,sans-serif;";
    link.style.cssText = "display:inline-flex;align-items:center;min-height:40px;padding:8px 12px;border:1px solid #aaa;border-radius:6px;color:inherit;text-decoration:none;";
    bar.appendChild(link);
    document.body.prepend(bar);
  }
})();
