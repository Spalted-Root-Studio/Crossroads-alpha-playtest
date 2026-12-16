/// <reference lib="webworker" />

import { runSimulationBatchAsync } from './batch';
import {
  profilesForSuite,
  type BalanceProfileSuite,
  type BalanceProfileWorkerRequest,
  type BalanceProfileWorkerResponse,
} from './profiles';

declare const self: DedicatedWorkerGlobalScope;
const worker = self;
let cancellationRequested = false;
let running = false;

function send(message: BalanceProfileWorkerResponse): void {
  worker.postMessage(message);
}

worker.addEventListener('message', (event: MessageEvent<BalanceProfileWorkerRequest>) => {
  if (event.data.type === 'cancel') {
    cancellationRequested = true;
    return;
  }
  if (event.data.type === 'start' && !running) {
    void runProfiles(event.data.suite ?? 'balance');
  }
});

async function runProfiles(suite: BalanceProfileSuite): Promise<void> {
  running = true;
  cancellationRequested = false;
  const profiles = profilesForSuite(suite);
  const profileCount = profiles.length;

  try {
    for (const [profileIndex, profile] of profiles.entries()) {
      let gamesCompleted = 0;
      const report = await runSimulationBatchAsync(profile.options, {
        shouldCancel: () => cancellationRequested,
        onProgress: (progress) => {
          gamesCompleted = progress.gamesCompleted;
          if (progress.gamesCompleted % 5 === 0 || progress.gamesCompleted === progress.gamesTotal) {
            send({
              type: 'progress',
              profileId: profile.id,
              profileIndex: profileIndex + 1,
              profileCount,
              gamesCompleted: progress.gamesCompleted,
              gamesTotal: progress.gamesTotal,
            });
          }
        },
      });
      if (report === null) {
        send({
          type: 'cancelled',
          profileId: profile.id,
          profileIndex: profileIndex + 1,
          gamesCompleted,
          gamesTotal: profile.options.games,
        });
        return;
      }
      send({ type: 'profile-complete', profile, report });
    }
    send({ type: 'complete' });
  } catch (error) {
    send({
      type: 'error',
      message: error instanceof Error ? error.message : 'The balance validation profiles failed.',
    });
  } finally {
    running = false;
  }
}
