import { resolveHostConfig } from './config.js';
import { HostConfigError } from './estate.js';
import { createHost } from './server.js';

function start(): void {
  let config;
  try {
    config = resolveHostConfig(process.env);
  } catch (error) {
    if (error instanceof HostConfigError) {
      process.stderr.write(`SDA_API_HOST_CONFIGURATION_INVALID: ${error.code}: ${error.message}\n`);
      process.exit(2);
    }
    throw error;
  }
  const host = createHost(config);
  host.server.listen(config.port, config.host, () => {
    process.stdout.write(
      `${JSON.stringify({
        event: 'sda-api-host-started',
        endpoint: `http://${config.host}:${config.port}`,
        estateDir: config.cli.estateDir,
        cli: [config.cli.command, ...config.cli.baseArgs].join(' ')
      })}\n`
    );
  });
  const shutdown = (): void => {
    host.supervisor.close();
    host.server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
