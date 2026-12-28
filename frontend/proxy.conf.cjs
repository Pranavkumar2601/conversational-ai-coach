const { loadEnvFile } = require('node:process');
const { join } = require('node:path');

loadEnvFile(join(__dirname, '.env'));

const target = process.env.BACKEND_URL?.trim();

if (!target) {
  throw new Error('Set BACKEND_URL in frontend/.env before starting Angular.');
}

module.exports = {
  '/coach-modes': { target },
  '/health': { target },
  '/practice/**': { target },
  '/interviews/**':{target},
  '/ws/**': { target, ws: true },
};