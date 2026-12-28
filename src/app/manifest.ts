import type { MetadataRoute } from "next";

/** Lets phones install TenantPorch from the browser ("Add to Home Screen"). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/start",
    name: "TenantPorch",
    short_name: "TenantPorch",
    start_url: "/start",
    scope: "/",
    display: "standalone",
    background_color: "#f8f9fd",
    theme_color: "#f8f9fd",
    icons: [
      { src: "/branding/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/branding/app-icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
