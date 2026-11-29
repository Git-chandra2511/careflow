/** @type {import('next').NextConfig} */
const nextConfig = {
  allowedDevOrigins: ['uncle-demotion-bulldozer.ngrok-free.dev', '*.ngrok-free.dev', '10.33.6.54'],
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
}

export default nextConfig
