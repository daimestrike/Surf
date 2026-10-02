import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  output: "standalone",
  turbopack: {
    root: path.resolve(__dirname),
  },
  // Сборка трассирует весь проект (см. предупреждение про NFT при next build) —
  // в standalone попадал каталог backups/ с локальными архивами. Один такой на
  // 1,3 ГБ уехал на сервер через deploy.sh и забил диск. Архивам и тестам в
  // сборке делать нечего
  outputFileTracingExcludes: {
    "/*": ["backups/**/*", "tests/**/*", "scripts/**/*", "**/*.db", "**/*.db-journal"],
  },
};

export default nextConfig;
