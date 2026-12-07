import { FerryTiltApp } from './app';
import { createDailyInit, DAILY_INIT_DEFAULTS } from './init/dailyInit';

const canvas = document.getElementById('scene');
if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Ferry Tilt: #scene canvas missing');

// Errors before the game exists are kept and handed to it once it does.
const earlyErrors: string[] = [];
let app: FerryTiltApp | null = null;
const recordError = (message: string): void => {
  if (app) app.recordError(message);
  else earlyErrors.push(message);
};
window.addEventListener('error', (e) => recordError(String(e.message)));
window.addEventListener('unhandledrejection', (e) => recordError(String(e.reason)));

// The server's UTC date decides the puzzle. The game is only built once that
// is settled, so no run can start on a placeholder challenge; until then
// game.html shows the home screen with Play disabled.
const init = createDailyInit({
  ...DAILY_INIT_DEFAULTS,
  request: (signal) => fetch('/api/init', { signal }),
  now: () => new Date(),
});

const boot = async (): Promise<void> => {
  const daily = await init();
  if (daily.source !== 'server') {
    console.warn(
      `Ferry Tilt: /api/init unusable (${daily.failure}); playing ${daily.challenge.dateKey} from the device's UTC clock`
    );
  }
  const created = new FerryTiltApp(canvas, daily);
  for (const message of earlyErrors) created.recordError(message);
  app = created;
  if (new URLSearchParams(window.location.search).has('debug')) {
    Object.assign(window, {
      __ferryTilt: { snapshot: () => created.debugSnapshot(), ...created.debugActions() },
    });
  }
  created.start();
};

boot().catch((error: unknown) => {
  recordError(String(error));
  const note = document.getElementById('home-note');
  if (note) {
    note.textContent = "Ferry Tilt couldn't start on this device. Reload the post to try again.";
    note.hidden = false;
  }
  const play = document.getElementById('home-play');
  if (play) play.textContent = "Couldn't start";
});
