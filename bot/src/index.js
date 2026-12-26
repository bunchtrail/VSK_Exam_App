const path = require('path');
const fs = require('fs');
const { startBot } = require('./telegramBot');

const projectRoot = path.resolve(__dirname, '..');
const envPath = path.resolve(projectRoot, '.env');

// Lightweight .env loader to avoid extra dependencies
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .forEach((line) => {
      const [key, ...rest] = line.split('=');
      if (key && !(key in process.env)) {
        process.env[key] = rest.join('=').trim();
      }
    });
}

const token =
  process.env.BOT_TOKEN ||
  process.env.TELEGRAM_BOT_TOKEN ||
  process.env.TG_BOT_TOKEN;

if (!token) {
  console.error(
    'Missing BOT_TOKEN. Provide it via environment variable or .env file.'
  );
  process.exit(1);
}

startBot({ token })
  .then((bot) => {
    console.log('Telegram bot started successfully.');
    const shutdown = (signal) => {
      console.log(`Received ${signal}, stopping polling...`);
      Promise.resolve(bot.stopPolling())
        .catch(() => {})
        .finally(() => process.exit(0));
    };
    process.once('SIGTERM', () => shutdown('SIGTERM'));
    process.once('SIGINT', () => shutdown('SIGINT'));
  })
  .catch((error) => {
    console.error('Failed to start Telegram bot:', error);
    process.exit(1);
  });
