import 'dotenv/config';
import { scoreResults } from '../jobs/scoreResults';

const result = await scoreResults();
console.log(`Checked ${result.matchesChecked} matches, updated ${result.matchesUpdated}, scored ${result.predictionsScored} predictions (${result.durationMs}ms)`);
process.exit(0);
