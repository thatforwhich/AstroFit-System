import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "AstroFit",
    short_name: "AstroFit",
    description: "Self-hosted lifting and cardio tracker",
    // The app opens on the System. `id` keeps the identity installs got from the old start_url.
    id: "/",
    start_url: "/system",
    display: "standalone",
    background_color: "#0d0b10",
    theme_color: "#0d0b10",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
