import 'dotenv/config';
import { syncStandings } from '../jobs/syncStandings';

const result = await syncStandings();
console.log(`Upserted ${result.standingsUpserted} table rows (${result.standingsSkippedTeams} unknown teams skipped)`);
process.exit(0);
