/** @type {import('next').NextConfig} */
const nextConfig = {
  // Document uploads go through a server action; the default limit is 1 MB.
  experimental: { serverActions: { bodySizeLimit: "4.5mb" } },
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
};

export default nextConfig;
