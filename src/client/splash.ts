import { requestExpandedMode } from '@devvit/web/client';
import { getDailyChallenge, dateKeyUTC } from '../shared/game/daily';
import { getCargoDef } from '../shared/game/cargo';

const play = document.getElementById('play');
const cargo = document.getElementById('cargo');
const lede = document.getElementById('lede');

const challenge = getDailyChallenge(dateKeyUTC(new Date()));

if (cargo) {
  // Show today's heaviest three stacked on deck as a teaser.
  const heaviest = [...challenge.cargoIds]
    .sort((a, b) => getCargoDef(b).mass - getCargoDef(a).mass)
    .slice(0, 3);
  cargo.textContent = heaviest.map((id) => getCargoDef(id).emoji).join('');
}
if (lede) {
  const total = challenge.cargoIds.reduce((sum, id) => sum + getCargoDef(id).mass, 0);
  lede.textContent = `Day ${challenge.dayNumber}: seven items, ${total} kg. Don't tip the boat.`;
}

play?.addEventListener('click', (event) => {
  try {
    requestExpandedMode(event, 'game');
  } catch (error) {
    console.error('Ferry Tilt: could not open expanded mode', error);
  }
});
