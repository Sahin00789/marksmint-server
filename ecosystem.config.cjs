const path = require('node:path');

module.exports = {
  apps: [
    {
      name: 'marksmint-server',
      script: path.join(__dirname, 'dist', 'index.js'),
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
