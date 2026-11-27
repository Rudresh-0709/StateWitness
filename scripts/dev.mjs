import { concurrently } from 'concurrently';

/**
 * Starts all StateWitness workspaces concurrently while safely absorbing
 * optional --port / --host CLI flags passed by preview runtimes.
 */
function parseCliOverrides(argv) {
  let port = process.env.PORT || '3000';
  let host = process.env.HOST || '0.0.0.0';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--port' && argv[i + 1]) {
      port = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--port=')) {
      port = arg.slice('--port='.length);
    } else if (arg === '--host' && argv[i + 1]) {
      host = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--host=')) {
      host = arg.slice('--host='.length);
    }
  }

  return { port, host };
}

const { port, host } = parseCliOverrides(process.argv.slice(2));

const { result } = concurrently(
  [
    {
      name: 'target',
      command: 'npm run dev -w target-app',
      prefixColor: 'cyan',
    },
    {
      name: 'server',
      command: 'npm run dev -w server',
      prefixColor: 'yellow',
    },
    {
      name: 'dash',
      command: 'npm run dev -w dashboard',
      prefixColor: 'magenta',
    },
    {
      name: 'gateway',
      command: 'tsx server.ts',
      prefixColor: 'white',
      env: { ...process.env, PORT: port, HOST: host },
    },
  ],
  {
    prefix: 'name',
    killOthersOn: ['failure', 'success'],
    restartTries: 0,
  }
);

result.then(
  () => process.exit(0),
  () => process.exit(1)
);
