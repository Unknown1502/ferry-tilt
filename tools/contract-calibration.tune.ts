/**
 * Sails the 35 calibration fixtures (7 per archetype) with three pilot-bot
 * variants and prints the per-day table and the summary used in docs/REPLAYABILITY.md.
 *   npx vitest run --config tools/vitest.tune.config.ts -t calibration --disableConsoleIntercept
 * About four minutes. A bot is a rough pilot, not a player.
 */
import { it } from 'vitest';
import { fixtureDates, runFixture, summarize, type Fixture } from '../src/shared/game/contractCalibration.testkit';

it('calibration: 35 fixtures x 3 bot variants', () => {
  const fixtures: Fixture[] = fixtureDates(7).map((d) => runFixture(d));
  for (const f of fixtures) {
    const cells = f.runs.map((r) => `${r.delivered ? 'D' : '-'}${r.contractMet ? 'C' : '-'}${r.objectiveMet ? 'O' : '-'} ${r.value.toFixed(2)}/${r.margin.toFixed(2)}`);
    console.log(`${f.dateKey} ${f.archetype.padEnd(17)} ${f.contract.padEnd(15)} ${cells.join(' | ')}`);
  }
  console.log(JSON.stringify(summarize(fixtures), null, 1));
});
