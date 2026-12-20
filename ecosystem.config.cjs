const fs = require('node:fs');
const path = require('node:path');

let appVersion = '1.0.0';
try {
  const buildInfoPath = path.join(__dirname, 'build-info.json');
  if (fs.existsSync(buildInfoPath)) {
    const info = JSON.parse(fs.readFileSync(buildInfoPath, 'utf8'));
    if (info && info.version) appVersion = String(info.version);
  }
} catch {
  // Fallback to default version if build-info.json cannot be read
}

module.exports = {
  apps: [
    {
      name: 'director',
      script: 'node',
      args: 'dist-server/server.js',
      cwd: __dirname,
      version: appVersion,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '512M',
      env: {
        NODE_ENV: 'production',
        PORT: process.env.PORT || 3000,
      },
      env_file: '.env',
      out_file: './logs/director-out.log',
      error_file: './logs/director-error.log',
      merge_logs: true,
      time: true,
    },
  ],
};
