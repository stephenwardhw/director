const fs = require('node:fs');
const path = require('node:path');

let appVersion = '1.0.0';
try {
  const buildInfoPath = path.join(__dirname, 'build-info.json');
  const pkgPath = path.join(__dirname, 'package.json');
  if (fs.existsSync(buildInfoPath)) {
    const info = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'));
    if (info && info.version) appVersion = String(info.version);
  } else if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg && pkg.version) appVersion = String(pkg.version);
  }
} catch {
  // Fallback to default version if metadata files cannot be read
}

let dotEnvPort;
try {
  const envPath = path.join(__dirname, '.env');
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    const match = content.match(/^\s*PORT\s*=\s*["']?(\d+)["']?\s*$/m);
    if (match && match[1]) dotEnvPort = match[1];
  }
} catch {
  // Ignore .env read errors; server/config.ts also loads .env
}

const envConfig = {
  NODE_ENV: 'production',
};
if (dotEnvPort) {
  envConfig.PORT = dotEnvPort;
} else if (process.env.PORT) {
  envConfig.PORT = process.env.PORT;
}

module.exports = {
  apps: [
    {
      name: 'director',
      script: 'dist-server/server.js',
      interpreter: 'node',
      cwd: __dirname,
      version: appVersion,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: envConfig,
      env_file: '.env',
      out_file: './logs/director-out.log',
      error_file: './logs/director-error.log',
      merge_logs: true,
      time: true,
    },
  ],
};
