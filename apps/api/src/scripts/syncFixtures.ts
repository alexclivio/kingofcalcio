import 'dotenv/config';
import { syncFixtures } from '../jobs/syncFixtures';

const result = await syncFixtures();
console.log(`Synced ${result.teamsUpserted} teams and ${result.matchesUpserted} matches (${result.durationMs}ms)`);
